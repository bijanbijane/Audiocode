/**
 * Signed model catalog + streaming artifact proxy for UDBR Phase 1.
 * Streams upstream Range responses; never buffers a full large model.
 */

import { MODEL_CATALOG_MANIFEST_BODY } from './modelCatalogManifestBody';
import { MODEL_CATALOG_MANIFEST_SIG } from './modelCatalogManifestSig';
import { MODEL_CATALOG_UPSTREAM_ALLOWLIST } from './modelCatalogUpstream';

const MAX_RANGE_BYTES = 1_048_576;
const ARTIFACT_PATH_RE =
  /^\/api\/v1\/model-artifacts\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)$/;

type UpstreamEntry = {
  readonly upstreamUrl: string;
  readonly byteLength: number;
  readonly sha256: string;
};

const UPSTREAM_ARTIFACTS: Readonly<Record<string, UpstreamEntry>> =
  MODEL_CATALOG_UPSTREAM_ALLOWLIST.artifacts;
const MANIFEST_BODY = MODEL_CATALOG_MANIFEST_BODY;
const MANIFEST_SIG = MODEL_CATALOG_MANIFEST_SIG;

function json(payload: unknown, status = 200): Response {
  return Response.json(payload, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

function parseSingleByteRange(
  header: string | null,
  totalSize: number,
): { start: number; endInclusive: number } | { error: Response } | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (!trimmed.toLowerCase().startsWith('bytes=')) {
    return {
      error: json({ error: 'MODEL_RANGE_PROTOCOL_INVALID', message: 'Range unit must be bytes' }, 416),
    };
  }
  const spec = trimmed.slice('bytes='.length);
  if (spec.includes(',') || spec.startsWith('-')) {
    return {
      error: json(
        { error: 'MODEL_RANGE_PROTOCOL_INVALID', message: 'Multi-range and suffix ranges are rejected' },
        416,
      ),
    };
  }
  const m = /^(\d+)-(\d+)$/.exec(spec);
  if (!m) {
    return {
      error: json({ error: 'MODEL_RANGE_PROTOCOL_INVALID', message: 'Malformed Range' }, 416),
    };
  }
  const start = Number(m[1]);
  const endInclusive = Number(m[2]);
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(endInclusive) ||
    start < 0 ||
    endInclusive < start ||
    endInclusive >= totalSize
  ) {
    return {
      error: new Response(null, {
        status: 416,
        headers: {
          'Content-Range': `bytes */${totalSize}`,
          'Cache-Control': 'no-store',
        },
      }),
    };
  }
  const length = endInclusive - start + 1;
  if (length > MAX_RANGE_BYTES) {
    return {
      error: json(
        {
          error: 'MODEL_RANGE_PROTOCOL_INVALID',
          message: `Range exceeds ${MAX_RANGE_BYTES} byte ceiling`,
        },
        416,
      ),
    };
  }
  return { start, endInclusive };
}

export function handleModelCatalogGet(path: string): Response | null {
  if (path === '/api/v1/model-catalog/manifest.json') {
    return new Response(MANIFEST_BODY, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=60',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }
  if (path === '/api/v1/model-catalog/manifest.sig') {
    return new Response(`${MANIFEST_SIG}\n`, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'public, max-age=60',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }
  return null;
}

export async function handleModelArtifactGet(request: Request, path: string): Promise<Response | null> {
  const match = ARTIFACT_PATH_RE.exec(path);
  if (!match) return null;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json({ error: 'METHOD_NOT_ALLOWED' }, 405);
  }

  const key = `${match[1]}/${match[2]}/${match[3]}`;
  const entry = UPSTREAM_ARTIFACTS[key];
  if (!entry) {
    return json({ error: 'NOT_FOUND', message: 'Unknown model artifact' }, 404);
  }

  const range = parseSingleByteRange(request.headers.get('Range'), entry.byteLength);
  if (range && 'error' in range) return range.error;

  // Large artifacts require a bounded Range (never serve full 38 MiB through the Worker).
  if (!range && entry.byteLength > MAX_RANGE_BYTES) {
    return new Response(null, {
      status: 416,
      headers: {
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes */${entry.byteLength}`,
        'Cache-Control': 'no-store',
      },
    });
  }

  const upstreamHeaders = new Headers();
  if (range && !('error' in range)) {
    upstreamHeaders.set('Range', `bytes=${range.start}-${range.endInclusive}`);
  }

  const upstreamRes = await fetch(entry.upstreamUrl, {
    method: 'GET',
    headers: upstreamHeaders,
    redirect: 'follow',
  });

  if (range && !('error' in range)) {
    if (upstreamRes.status !== 206) {
      return json(
        {
          error: 'MODEL_RANGE_PROTOCOL_INVALID',
          message: `Upstream returned HTTP ${upstreamRes.status}; expected 206`,
        },
        502,
      );
    }
    const contentRange = upstreamRes.headers.get('Content-Range');
    const expected = `bytes ${range.start}-${range.endInclusive}/${entry.byteLength}`;
    if (!contentRange || !contentRange.replace(/\s+/g, ' ').startsWith(`bytes ${range.start}-${range.endInclusive}/`)) {
      return json(
        {
          error: 'MODEL_RANGE_PROTOCOL_INVALID',
          message: `Upstream Content-Range mismatch (got ${contentRange}, expected ${expected})`,
        },
        502,
      );
    }
    // Stream body through; do not buffer.
    return new Response(request.method === 'HEAD' ? null : upstreamRes.body, {
      status: 206,
      headers: {
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${range.start}-${range.endInclusive}/${entry.byteLength}`,
        'Content-Length': String(range.endInclusive - range.start + 1),
        'Content-Type':
          match[3] === 'tokens.txt' ? 'text/plain; charset=utf-8' : 'application/octet-stream',
        ETag: `"${entry.sha256}"`,
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  // Small full-object responses (tokens.txt).
  if (upstreamRes.status !== 200) {
    return json({ error: 'UPSTREAM_FETCH_FAILED', message: `HTTP ${upstreamRes.status}` }, 502);
  }
  return new Response(request.method === 'HEAD' ? null : upstreamRes.body, {
    status: 200,
    headers: {
      'Accept-Ranges': 'bytes',
      'Content-Length': String(entry.byteLength),
      'Content-Type':
        match[3] === 'tokens.txt' ? 'text/plain; charset=utf-8' : 'application/octet-stream',
      ETag: `"${entry.sha256}"`,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export const MODEL_CATALOG_MANIFEST_BODY_FOR_TESTS = MANIFEST_BODY;
export const MODEL_CATALOG_MANIFEST_SIG_FOR_TESTS = MANIFEST_SIG;

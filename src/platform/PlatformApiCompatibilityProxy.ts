/**
 * COMPATIBILITY PROXY FOR SEPARATED HOSTED PLATFORM API
 * Forwards `/api/v1/crypto/public-key`, `/api/v1/license/lease`, and `/api/v1/models/:id/manifest`
 * to the Fastify Platform API when `PLATFORM_API_BASE_URL` is configured in hosted mode.
 */

import type express from 'express';

export function normalizeLegacyPlatformLeaseRequestBody(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return {};
  }
  const obj = body as Record<string, unknown>;
  // Never trust client-supplied plan or userId overrides on legacy Express compatibility routes.
  return {
    deviceFingerprint:
      typeof obj.deviceFingerprint === 'string' ? obj.deviceFingerprint.trim() : undefined,
    graceDays: typeof obj.graceDays === 'number' && Number.isFinite(obj.graceDays) ? obj.graceDays : undefined,
  };
}

export async function forwardPlatformApiCompatibilityRequest(
  req: express.Request,
  res: express.Response,
  options: {
    readonly path: string;
    readonly method: 'GET' | 'POST';
  },
): Promise<void> {
  const baseUrl = process.env.PLATFORM_API_BASE_URL?.trim();
  if (!baseUrl) {
    res.status(503).json({
      error: 'PLATFORM_API_UNCONFIGURED',
      message: 'Hosted Platform API base URL (PLATFORM_API_BASE_URL) is not configured.',
    });
    return;
  }

  let target: URL;
  try {
    target = new URL(options.path, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
  } catch {
    res.status(502).json({
      error: 'INVALID_PLATFORM_API_URL',
      message: 'Configured PLATFORM_API_BASE_URL is invalid.',
    });
    return;
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (typeof req.headers.authorization === 'string') {
    headers.Authorization = req.headers.authorization;
  }
  if (options.method === 'POST') {
    headers['Content-Type'] = 'application/json';
  }

  try {
    const upstream = await fetch(target.toString(), {
      method: options.method,
      headers,
      ...(options.method === 'POST' ? { body: JSON.stringify(req.body ?? {}) } : {}),
    });
    const text = await upstream.text();
    const ct = upstream.headers.get('content-type');
    if (ct) {
      res.setHeader('Content-Type', ct);
    }
    res.status(upstream.status).send(text);
  } catch (err) {
    res.status(502).json({
      error: 'PLATFORM_API_PROXY_FAILED',
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

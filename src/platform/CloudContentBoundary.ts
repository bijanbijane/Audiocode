/**
 * AC-09-002 Path B: Hard boundary — Studio must not egress Audio/Transcript/Project/Path to PG/D1.
 * No R2/S3 user audio.
 */

export const CLOUD_CONTENT_DENYLIST_KEYS = [
  'audioSamples',
  'pcm',
  'transcriptText',
  'transcriptTokens',
  'tokens',
  'projectSnapshot',
  'audioBlob',
  'wavBytes',
  'filePath',
  'absolutePath',
  'opfsPath',
  'sourceAudioHash',
  'exactSampleCount',
] as const;

export type CloudContentDenyKey = (typeof CLOUD_CONTENT_DENYLIST_KEYS)[number];

export class CloudContentEgressError extends Error {
  readonly code = 'CLOUD_CONTENT_EGRESS_DENIED';
  constructor(readonly keys: readonly string[]) {
    super(`CLOUD_CONTENT_EGRESS_DENIED: forbidden keys ${keys.join(',')}`);
    this.name = 'CloudContentEgressError';
  }
}

export function findForbiddenContentKeys(payload: unknown, pathPrefix = ''): string[] {
  if (payload == null || typeof payload !== 'object') return [];
  if (Array.isArray(payload)) {
    return payload.flatMap((item, i) => findForbiddenContentKeys(item, `${pathPrefix}[${i}]`));
  }
  const out: string[] = [];
  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    const full = pathPrefix ? `${pathPrefix}.${key}` : key;
    if ((CLOUD_CONTENT_DENYLIST_KEYS as readonly string[]).includes(key)) {
      out.push(full);
    }
    if (value && typeof value === 'object') {
      out.push(...findForbiddenContentKeys(value, full));
    }
  }
  return out;
}

export function assertNoUserContentEgress(payload: unknown): void {
  const hits = findForbiddenContentKeys(payload);
  if (hits.length > 0) throw new CloudContentEgressError(hits);
}

/** Studio/Account cloud payloads may only carry allowlisted billing/identity fields. */
export const CLOUD_ACCOUNT_ALLOWLIST = [
  'email',
  'password',
  'planTier',
  'orderId',
  'idempotencyKey',
  'deviceId',
  'locale',
  'eventType',
  'count',
  'metric',
] as const;

export function isR2OrS3UserAudioBinding(envLike: Record<string, unknown>): boolean {
  const keys = Object.keys(envLike);
  return keys.some(
    (k) =>
      /^(R2_|AWS_S3_|S3_BUCKET|USER_AUDIO_BUCKET)/i.test(k) ||
      (typeof envLike[k] === 'object' &&
        envLike[k] !== null &&
        'put' in (envLike[k] as object) &&
        /audio|user.?content/i.test(k)),
  );
}

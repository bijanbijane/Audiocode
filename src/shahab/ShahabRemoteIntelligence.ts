/**
 * SHAHAB Remote Intelligence & Artifact Download URL Policy Guards
 */

import type {
  ShahabCandidateModelRecord,
  ShahabThirdPartyReuseItem,
} from './ShahabContracts';

const SHA1_COMMIT_RE = /^[a-f0-9]{40}$/i;

export function isImmutableCommitSha(revision: string): boolean {
  return typeof revision === 'string' && SHA1_COMMIT_RE.test(revision.trim());
}

export interface AllowedRemoteUrlOptions {
  readonly allowedHosts?: readonly string[];
}

function isDisallowedHostnameOrIp(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  const parts = lower.split('.').map((p) => Number(p));
  if (parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  if (lower.startsWith('fe80:') || lower.startsWith('fc00:') || lower.startsWith('fd')) {
    return true;
  }
  return false;
}

export function assertAllowedRemoteUrl(rawUrl: string, opts: AllowedRemoteUrlOptions = {}): URL {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    throw new Error('REMOTE_URL_INVALID: URL must be a non-empty string.');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('REMOTE_URL_INVALID: Malformed remote URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`REMOTE_URL_INSECURE_PROTOCOL: Only https:// is permitted (got ${parsed.protocol}).`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('REMOTE_URL_CREDENTIALS_FORBIDDEN: Embedded credentials are not allowed in remote URLs.');
  }
  if (isDisallowedHostnameOrIp(parsed.hostname)) {
    throw new Error(`REMOTE_URL_PRIVATE_HOST_BLOCKED: Host "${parsed.hostname}" is loopback or private.`);
  }
  if (opts.allowedHosts && opts.allowedHosts.length > 0) {
    const hostLower = parsed.hostname.toLowerCase();
    const ok = opts.allowedHosts.some((h) => h.toLowerCase() === hostLower);
    if (!ok) {
      throw new Error(`REMOTE_URL_HOST_NOT_ALLOWED: Host "${parsed.hostname}" is outside the allowlist.`);
    }
  }
  return parsed;
}

export class SHAHABRepositoryResolver {
  public async discoverAllTargets(environmentId: string): Promise<{
    readonly environmentId: string;
    readonly status: 'BLOCKED';
    readonly reason: string;
    readonly candidates: readonly ShahabCandidateModelRecord[];
    readonly thirdPartyReuseInventory: readonly ShahabThirdPartyReuseItem[];
  }> {
    return {
      environmentId,
      status: 'BLOCKED',
      reason: 'Remote repository metadata discovery is not configured; no repositories were inspected.',
      candidates: [],
      thirdPartyReuseInventory: [],
    };
  }
}

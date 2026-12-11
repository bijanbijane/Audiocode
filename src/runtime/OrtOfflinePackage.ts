/**
 * AC-08-006: version-pinned ORT WASM/JS offline package with integrity hashes.
 * Fail-closed on missing/mismatch — never rely on opaque browser HTTP cache alone.
 */

export const ORT_OFFLINE_CACHE_NAME = 'avapardaz-ort-v1.31.1';
export const ORT_PACKAGE_VERSION = '1.31.1';

export interface OrtAssetPin {
  readonly path: string;
  readonly sha256Hex: string;
}

/** Pins filled at build/dev time; tests inject fixtures. Empty sha means "presence-only" until hashed. */
export const ORT_ASSET_PINS: readonly OrtAssetPin[] = [
  { path: '/ort/ort-wasm-simd-threaded.jsep.mjs', sha256Hex: '' },
  { path: '/ort/ort-wasm-simd-threaded.jsep.wasm', sha256Hex: '' },
];

export class OrtIntegrityError extends Error {
  readonly code: 'ORT_ASSET_MISSING' | 'ORT_HASH_MISMATCH' | 'ORT_PACKAGE_INCOMPLETE';
  constructor(
    code: OrtIntegrityError['code'],
    readonly assetPath: string,
    detail?: string,
  ) {
    super(`${code}: ${assetPath}${detail ? ` (${detail})` : ''}`);
    this.name = 'OrtIntegrityError';
    this.code = code;
  }
}

export function isOrtAssetPath(pathname: string): boolean {
  return pathname === '/ort' || pathname.startsWith('/ort/');
}

export async function sha256HexOfBytes(bytes: ArrayBuffer | Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    // Node fallback for unit tests
    const { createHash } = await import('node:crypto');
    const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    return createHash('sha256').update(buf).digest('hex');
  }
  const src = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const copy = new Uint8Array(src.byteLength);
  copy.set(src);
  const digest = await subtle.digest('SHA-256', copy);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function verifyOrtAssetBytes(params: {
  readonly path: string;
  readonly bytes: ArrayBuffer | Uint8Array;
  readonly expectedSha256Hex?: string;
}): Promise<void> {
  if (!params.bytes || (params.bytes as ArrayBuffer).byteLength === 0) {
    throw new OrtIntegrityError('ORT_ASSET_MISSING', params.path);
  }
  const expected = params.expectedSha256Hex?.trim().toLowerCase();
  if (!expected) return;
  const actual = (await sha256HexOfBytes(params.bytes)).toLowerCase();
  if (actual !== expected) {
    throw new OrtIntegrityError('ORT_HASH_MISMATCH', params.path, `expected ${expected}, got ${actual}`);
  }
}

export async function verifyOrtOfflinePackage(params: {
  readonly pins: readonly OrtAssetPin[];
  readonly loadAsset: (path: string) => Promise<ArrayBuffer | null>;
}): Promise<{ readonly verified: readonly string[] }> {
  const verified: string[] = [];
  for (const pin of params.pins) {
    const bytes = await params.loadAsset(pin.path);
    if (!bytes) {
      throw new OrtIntegrityError('ORT_ASSET_MISSING', pin.path);
    }
    await verifyOrtAssetBytes({
      path: pin.path,
      bytes,
      expectedSha256Hex: pin.sha256Hex || undefined,
    });
    verified.push(pin.path);
  }
  if (verified.length === 0) {
    throw new OrtIntegrityError('ORT_PACKAGE_INCOMPLETE', '/ort/');
  }
  return { verified };
}

/** Resolve pins with live hashes from a directory of ORT dist files (Node). */
export async function buildOrtPinsFromDistDir(distDir: string): Promise<OrtAssetPin[]> {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { createHash } = await import('node:crypto');
  const pins: OrtAssetPin[] = [];
  if (!fs.existsSync(distDir)) return pins;
  for (const entry of fs.readdirSync(distDir)) {
    if (!entry.startsWith('ort-wasm')) continue;
    if (!entry.endsWith('.mjs') && !entry.endsWith('.wasm')) continue;
    const full = path.join(distDir, entry);
    const buf = fs.readFileSync(full);
    pins.push({
      path: `/ort/${entry}`,
      sha256Hex: createHash('sha256').update(buf).digest('hex'),
    });
  }
  return pins.sort((a, b) => a.path.localeCompare(b.path));
}

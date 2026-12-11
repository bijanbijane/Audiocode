/**
 * AC-08-006: version-pinned ORT WASM/JS offline package with integrity hashes.
 * Fail-closed on missing/mismatch — never rely on opaque browser HTTP cache alone.
 */

export const ORT_OFFLINE_CACHE_NAME = 'avapardaz-ort-v1.31.1';
export const ORT_PACKAGE_VERSION = '1.31.1';

export interface OrtAssetPin {
  readonly path: string;
  /** Trusted raw (post-decompress) SHA-256 when known; empty means presence-only. */
  readonly sha256Hex: string;
  readonly rawBytes?: number;
  readonly compressedSha256Hex?: string;
  readonly compressedBytes?: number;
}

/**
 * Default pin table (onnxruntime-web@1.31.1, verified against node_modules + MODEL-PROVENANCE).
 * WASM-F007: release-manifest.ortRuntimeAssets via `pinsFromReleaseManifest()` overrides at runtime.
 */
export const ORT_ASSET_PINS: readonly OrtAssetPin[] = [
  {
    path: '/ort/ort-wasm-simd-threaded.jsep.mjs',
    sha256Hex: '7838b4b2e77d6f1a739cd0de800e7f18a089328b365e6af4d416a88a94fd7fd3',
    rawBytes: 47250,
  },
  {
    path: '/ort/ort-wasm-simd-threaded.jsep.wasm',
    sha256Hex: '5ab8361783822d02a57d1e97cf2514bceb451a628f2b29ae0d7b6e618201ff8f',
    rawBytes: 29_520_971,
  },
  {
    path: '/ort/ort-wasm-simd-threaded.wasm',
    sha256Hex: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d',
    rawBytes: 14_848_852,
  },
];

/** WASM-F007/F010: map additive release-manifest ORT records into verifier pins. */
export function pinsFromReleaseManifest(manifest: {
  readonly ortRuntimeAssets?: ReadonlyArray<{
    readonly logicalPath: string;
    readonly rawSha256: string;
    readonly rawBytes?: number;
    readonly compressedSha256?: string;
    readonly compressedBytes?: number;
  }>;
}): OrtAssetPin[] {
  const assets = manifest.ortRuntimeAssets ?? [];
  return assets.map((a) => ({
    path: a.logicalPath,
    sha256Hex: (a.rawSha256 || '').toLowerCase(),
    rawBytes: a.rawBytes,
    compressedSha256Hex: a.compressedSha256?.toLowerCase(),
    compressedBytes: a.compressedBytes,
  }));
}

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
  readonly expectedRawBytes?: number;
}): Promise<void> {
  if (!params.bytes || (params.bytes as ArrayBuffer).byteLength === 0) {
    throw new OrtIntegrityError('ORT_ASSET_MISSING', params.path);
  }
  const view =
    params.bytes instanceof Uint8Array ? params.bytes : new Uint8Array(params.bytes);
  // WASM-F002/F007: reject GZIP-labeled-as-WASM before hash compare.
  if (/\.wasm$/i.test(params.path)) {
    if (view.byteLength >= 2 && view[0] === 0x1f && view[1] === 0x8b) {
      throw new OrtIntegrityError(
        'ORT_HASH_MISMATCH',
        params.path,
        'body begins with GZIP magic; expected raw WASM 00 61 73 6d',
      );
    }
    if (view.byteLength < 4 || view[0] !== 0x00 || view[1] !== 0x61 || view[2] !== 0x73 || view[3] !== 0x6d) {
      throw new OrtIntegrityError(
        'ORT_HASH_MISMATCH',
        params.path,
        'missing WASM magic 00 61 73 6d',
      );
    }
  }
  if (
    typeof params.expectedRawBytes === 'number' &&
    Number.isFinite(params.expectedRawBytes) &&
    view.byteLength !== params.expectedRawBytes
  ) {
    throw new OrtIntegrityError(
      'ORT_HASH_MISMATCH',
      params.path,
      `size ${view.byteLength} != expected ${params.expectedRawBytes}`,
    );
  }
  const expected = params.expectedSha256Hex?.trim().toLowerCase();
  if (!expected) return;
  const actual = (await sha256HexOfBytes(view)).toLowerCase();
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
      expectedRawBytes: pin.rawBytes,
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

/**
 * WASM-F001 / WASM-F002 — Cloudflare Frontend Worker ORT WASM delivery contract.
 *
 * Stored assets are pre-gzipped (Workers Static Assets 25 MiB limit). The Worker
 * MUST decompress once and return raw WebAssembly bytes beginning with 00 61 73 6d
 * after ordinary HTTP content decoding. Never leave a GZIP package labeled as
 * application/wasm with a misleading Content-Encoding.
 */

export const WASM_MAGIC = new Uint8Array([0x00, 0x61, 0x73, 0x6d]);
export const GZIP_MAGIC = new Uint8Array([0x1f, 0x8b]);

/** Soft ceiling for a single decompressed ORT WASM module (bytes). */
export const MAX_RAW_WASM_BYTES = 40 * 1024 * 1024;
/** Soft ceiling for stored compressed asset (bytes). */
export const MAX_COMPRESSED_WASM_BYTES = 24 * 1024 * 1024;

export type WasmDeliveryErrorCode =
  | 'WASM_ASSET_METHOD_NOT_ALLOWED'
  | 'WASM_RUNTIME_ASSET_UNAVAILABLE'
  | 'WASM_FETCH_FAILED'
  | 'WASM_HTTP_ERROR'
  | 'WASM_UNEXPECTED_CONTENT_TYPE'
  | 'WASM_DECOMPRESSION_FAILED'
  | 'WASM_INVALID_MAGIC_BYTES'
  | 'WASM_INTEGRITY_FAILED'
  | 'WASM_RESOURCE_LIMIT_EXCEEDED';

export interface OrtWasmIntegrityRecord {
  readonly logicalPath: string;
  readonly packageVersion: string;
  readonly rawFileName: string;
  readonly rawBytes: number;
  readonly rawSha256: string;
  readonly compressedPath: string;
  readonly compressedBytes: number;
  readonly compressedSha256: string;
  readonly representation: 'raw-after-worker-decompress';
}

export interface ReleaseManifestOrtSection {
  readonly ortPackageVersion?: string;
  readonly ortRuntimeAssets?: readonly OrtWasmIntegrityRecord[];
  readonly buildId?: string;
  readonly gitSha?: string;
}

export function startsWithMagic(bytes: Uint8Array, magic: Uint8Array): boolean {
  if (bytes.byteLength < magic.byteLength) return false;
  for (let i = 0; i < magic.byteLength; i++) {
    if (bytes[i] !== magic[i]) return false;
  }
  return true;
}

export function isRawWasmMagic(bytes: Uint8Array): boolean {
  return startsWithMagic(bytes, WASM_MAGIC);
}

export function isGzipMagic(bytes: Uint8Array): boolean {
  return startsWithMagic(bytes, GZIP_MAGIC);
}

export function firstBytesHex(bytes: Uint8Array, count = 8): string {
  const n = Math.min(count, bytes.byteLength);
  let out = '';
  for (let i = 0; i < n; i++) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    const { createHash } = await import('node:crypto');
    return createHash('sha256').update(bytes).digest('hex');
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await subtle.digest('SHA-256', copy);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function gunzipBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    const { gunzipSync } = await import('node:zlib');
    return new Uint8Array(gunzipSync(compressed));
  }
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  const stream = new Blob([copy.buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

export function lookupOrtIntegrity(
  manifest: ReleaseManifestOrtSection | null | undefined,
  logicalPath: string,
): OrtWasmIntegrityRecord | null {
  const assets = manifest?.ortRuntimeAssets;
  if (!assets || assets.length === 0) return null;
  const normalized = logicalPath.startsWith('/') ? logicalPath : `/${logicalPath}`;
  return assets.find((a) => a.logicalPath === normalized) ?? null;
}

export interface ValidatedRawWasm {
  readonly bytes: Uint8Array;
  readonly rawSha256: string;
  readonly integrityVerified: boolean;
  readonly logicalPath: string;
}

/**
 * Convert stored gzip bytes into validated raw WASM.
 * Fail-closed on nested gzip, missing magic, size/digest mismatch.
 */
export async function materializeRawWasmFromGzip(params: {
  readonly logicalPath: string;
  readonly compressedBytes: Uint8Array;
  readonly expected?: OrtWasmIntegrityRecord | null;
}): Promise<ValidatedRawWasm> {
  const { logicalPath, compressedBytes, expected } = params;

  if (!compressedBytes || compressedBytes.byteLength === 0) {
    throw Object.assign(new Error('Empty compressed WASM asset'), {
      code: 'WASM_RUNTIME_ASSET_UNAVAILABLE' as const,
    });
  }
  if (compressedBytes.byteLength > MAX_COMPRESSED_WASM_BYTES) {
    throw Object.assign(new Error('Compressed WASM exceeds size budget'), {
      code: 'WASM_RESOURCE_LIMIT_EXCEEDED' as const,
    });
  }
  if (!isGzipMagic(compressedBytes)) {
    // If ASSETS already returned raw WASM, accept it when magic matches.
    if (isRawWasmMagic(compressedBytes)) {
      if (compressedBytes.byteLength > MAX_RAW_WASM_BYTES) {
        throw Object.assign(new Error('Raw WASM exceeds size budget'), {
          code: 'WASM_RESOURCE_LIMIT_EXCEEDED' as const,
        });
      }
      const rawSha256 = await sha256Hex(compressedBytes);
      if (expected) {
        if (
          expected.rawBytes !== compressedBytes.byteLength ||
          expected.rawSha256.toLowerCase() !== rawSha256
        ) {
          throw Object.assign(new Error('Raw WASM integrity mismatch'), {
            code: 'WASM_INTEGRITY_FAILED' as const,
          });
        }
      }
      return {
        bytes: compressedBytes,
        rawSha256,
        integrityVerified: Boolean(expected),
        logicalPath,
      };
    }
    throw Object.assign(
      new Error(
        `Expected GZIP or raw WASM; got magic ${firstBytesHex(compressedBytes)}`,
      ),
      { code: 'WASM_UNEXPECTED_CONTENT_TYPE' as const },
    );
  }

  if (expected && expected.compressedBytes === compressedBytes.byteLength) {
    const compressedSha = await sha256Hex(compressedBytes);
    if (expected.compressedSha256.toLowerCase() !== compressedSha) {
      throw Object.assign(new Error('Compressed WASM integrity mismatch'), {
        code: 'WASM_INTEGRITY_FAILED' as const,
      });
    }
  }

  let raw: Uint8Array;
  try {
    raw = await gunzipBytes(compressedBytes);
  } catch (err) {
    throw Object.assign(
      new Error(
        `WASM decompression failed: ${err instanceof Error ? err.message : String(err)}`,
      ),
      { code: 'WASM_DECOMPRESSION_FAILED' as const },
    );
  }

  if (raw.byteLength === 0 || raw.byteLength > MAX_RAW_WASM_BYTES) {
    throw Object.assign(new Error('Decompressed WASM size invalid'), {
      code: 'WASM_RESOURCE_LIMIT_EXCEEDED' as const,
    });
  }
  // Nested gzip must never reach the compiler.
  if (isGzipMagic(raw)) {
    throw Object.assign(new Error('Nested GZIP remains after one decompression'), {
      code: 'WASM_DECOMPRESSION_FAILED' as const,
    });
  }
  if (!isRawWasmMagic(raw)) {
    throw Object.assign(
      new Error(`Invalid WASM magic after gunzip: ${firstBytesHex(raw)}`),
      { code: 'WASM_INVALID_MAGIC_BYTES' as const },
    );
  }

  const rawSha256 = await sha256Hex(raw);
  if (expected) {
    if (expected.rawBytes !== raw.byteLength || expected.rawSha256.toLowerCase() !== rawSha256) {
      throw Object.assign(new Error('Raw WASM integrity mismatch after decompress'), {
        code: 'WASM_INTEGRITY_FAILED' as const,
      });
    }
  }

  return {
    bytes: raw,
    rawSha256,
    integrityVerified: Boolean(expected),
    logicalPath,
  };
}

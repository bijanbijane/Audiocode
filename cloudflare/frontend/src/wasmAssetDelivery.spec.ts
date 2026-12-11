import { describe, expect, it } from 'vitest';
import { gzipSync } from 'node:zlib';
import {
  firstBytesHex,
  isGzipMagic,
  isRawWasmMagic,
  materializeRawWasmFromGzip,
  sha256Hex,
  WASM_MAGIC,
} from './wasmAssetDelivery';

function makeMinimalWasmModule(): Uint8Array {
  // Minimal valid-looking WASM prefix + padding (not a complete module; magic is what we validate).
  const bytes = new Uint8Array(64);
  bytes.set(WASM_MAGIC, 0);
  // version 1
  bytes[4] = 0x01;
  bytes[5] = 0x00;
  bytes[6] = 0x00;
  bytes[7] = 0x00;
  for (let i = 8; i < bytes.length; i++) bytes[i] = i & 0xff;
  return bytes;
}

describe('wasmAssetDelivery (WASM-F001/F002)', () => {
  it('detects WASM and GZIP magics', () => {
    const raw = makeMinimalWasmModule();
    expect(isRawWasmMagic(raw)).toBe(true);
    expect(isGzipMagic(raw)).toBe(false);
    const gz = gzipSync(Buffer.from(raw));
    expect(isGzipMagic(new Uint8Array(gz))).toBe(true);
    expect(firstBytesHex(new Uint8Array(gz), 3)).toBe('1f8b08');
  });

  it('WASM-RT-002: gunzips once and yields raw \\0asm bytes matching digest', async () => {
    const raw = makeMinimalWasmModule();
    const rawSha = await sha256Hex(raw);
    const compressed = new Uint8Array(gzipSync(Buffer.from(raw)));
    const compressedSha = await sha256Hex(compressed);

    const result = await materializeRawWasmFromGzip({
      logicalPath: '/ort/ort-wasm-simd.wasm',
      compressedBytes: compressed,
      expected: {
        logicalPath: '/ort/ort-wasm-simd.wasm',
        packageVersion: '1.31.1',
        rawFileName: 'ort-wasm-simd.wasm',
        rawBytes: raw.byteLength,
        rawSha256: rawSha,
        compressedPath: '/ort/ort-wasm-simd.wasm.gz',
        compressedBytes: compressed.byteLength,
        compressedSha256: compressedSha,
        representation: 'raw-after-worker-decompress',
      },
    });

    expect(isRawWasmMagic(result.bytes)).toBe(true);
    expect(isGzipMagic(result.bytes)).toBe(false);
    expect(result.rawSha256).toBe(rawSha);
    expect(result.integrityVerified).toBe(true);
  });

  it('WASM-RT-004: rejects nested gzip after one decompress', async () => {
    const raw = makeMinimalWasmModule();
    const once = gzipSync(Buffer.from(raw));
    const nested = new Uint8Array(gzipSync(once));
    await expect(
      materializeRawWasmFromGzip({
        logicalPath: '/ort/x.wasm',
        compressedBytes: nested,
      }),
    ).rejects.toMatchObject({ code: 'WASM_DECOMPRESSION_FAILED' });
  });

  it('WASM-RT-004: rejects HTML-like non-gzip body', async () => {
    const html = new TextEncoder().encode('<!doctype html><html></html>');
    await expect(
      materializeRawWasmFromGzip({
        logicalPath: '/ort/x.wasm',
        compressedBytes: html,
      }),
    ).rejects.toMatchObject({ code: 'WASM_UNEXPECTED_CONTENT_TYPE' });
  });

  it('WASM-RT-004: rejects empty body', async () => {
    await expect(
      materializeRawWasmFromGzip({
        logicalPath: '/ort/x.wasm',
        compressedBytes: new Uint8Array(0),
      }),
    ).rejects.toMatchObject({ code: 'WASM_RUNTIME_ASSET_UNAVAILABLE' });
  });

  it('WASM-RT-005: rejects digest mismatch', async () => {
    const raw = makeMinimalWasmModule();
    const compressed = new Uint8Array(gzipSync(Buffer.from(raw)));
    await expect(
      materializeRawWasmFromGzip({
        logicalPath: '/ort/x.wasm',
        compressedBytes: compressed,
        expected: {
          logicalPath: '/ort/x.wasm',
          packageVersion: '1.31.1',
          rawFileName: 'x.wasm',
          rawBytes: raw.byteLength,
          rawSha256: '0'.repeat(64),
          compressedPath: '/ort/x.wasm.gz',
          compressedBytes: compressed.byteLength,
          compressedSha256: await sha256Hex(compressed),
          representation: 'raw-after-worker-decompress',
        },
      }),
    ).rejects.toMatchObject({ code: 'WASM_INTEGRITY_FAILED' });
  });

  it('accepts already-raw WASM when ASSETS returns decompressed bytes', async () => {
    const raw = makeMinimalWasmModule();
    const result = await materializeRawWasmFromGzip({
      logicalPath: '/ort/x.wasm',
      compressedBytes: raw,
    });
    expect(isRawWasmMagic(result.bytes)).toBe(true);
    expect(result.integrityVerified).toBe(false);
  });
});

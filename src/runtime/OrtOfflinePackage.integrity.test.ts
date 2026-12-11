import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyOrtAssetBytes, pinsFromReleaseManifest } from './OrtOfflinePackage';

test('WASM-F007: verifyOrtAssetBytes rejects GZIP-labeled WASM bodies', async () => {
  const gzipish = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0x01, 0x02, 0x03, 0x04]);
  await assert.rejects(
    () =>
      verifyOrtAssetBytes({
        path: '/ort/ort-wasm-simd.wasm',
        bytes: gzipish,
        expectedSha256Hex: undefined,
      }),
    /GZIP magic/,
  );
});

test('WASM-F007: verifyOrtAssetBytes rejects missing WASM magic', async () => {
  const junk = new Uint8Array([0x00, 0x01, 0x02, 0x03]);
  await assert.rejects(
    () =>
      verifyOrtAssetBytes({
        path: '/ort/ort-wasm-simd.wasm',
        bytes: junk,
      }),
    /missing WASM magic/,
  );
});

test('WASM-F010: pinsFromReleaseManifest maps raw digests', () => {
  const pins = pinsFromReleaseManifest({
    ortRuntimeAssets: [
      {
        logicalPath: '/ort/ort-wasm-simd.wasm',
        rawSha256: 'ABC',
        rawBytes: 10,
        compressedSha256: 'DEF',
        compressedBytes: 4,
      },
    ],
  });
  assert.equal(pins.length, 1);
  assert.equal(pins[0]!.path, '/ort/ort-wasm-simd.wasm');
  assert.equal(pins[0]!.sha256Hex, 'abc');
  assert.equal(pins[0]!.rawBytes, 10);
  assert.equal(pins[0]!.compressedSha256Hex, 'def');
});

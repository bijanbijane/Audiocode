import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OrtIntegrityError,
  sha256HexOfBytes,
  verifyOrtAssetBytes,
  verifyOrtOfflinePackage,
  isOrtAssetPath,
} from './OrtOfflinePackage';

test('AC-08-006: /ort/ paths are recognized for offline package', () => {
  assert.equal(isOrtAssetPath('/ort/ort-wasm.wasm'), true);
  assert.equal(isOrtAssetPath('/api/health'), false);
});

test('AC-08-006: missing asset fails closed', async () => {
  await assert.rejects(
    verifyOrtOfflinePackage({
      pins: [{ path: '/ort/missing.wasm', sha256Hex: 'ab'.repeat(32) }],
      loadAsset: async () => null,
    }),
    (err: unknown) => err instanceof OrtIntegrityError && err.code === 'ORT_ASSET_MISSING',
  );
});

test('AC-08-006: hash mismatch fails closed; matching hash passes', async () => {
  // Must begin with WASM magic — verifyOrtAssetBytes rejects non-WASM bodies for .wasm paths.
  const bytes = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0xaa, 0xbb]);
  const hex = await sha256HexOfBytes(bytes);
  await assert.rejects(
    verifyOrtAssetBytes({ path: '/ort/x.wasm', bytes, expectedSha256Hex: '00'.repeat(32) }),
    (err: unknown) => err instanceof OrtIntegrityError && err.code === 'ORT_HASH_MISMATCH',
  );
  await verifyOrtAssetBytes({ path: '/ort/x.wasm', bytes, expectedSha256Hex: hex });
  const ok = await verifyOrtOfflinePackage({
    pins: [{ path: '/ort/x.wasm', sha256Hex: hex }],
    loadAsset: async () => bytes.buffer,
  });
  assert.deepEqual([...ok.verified], ['/ort/x.wasm']);
});

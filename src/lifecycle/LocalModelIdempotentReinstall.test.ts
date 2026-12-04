import assert from 'node:assert/strict';
import test from 'node:test';
import {
  InMemoryModelChunkStorage,
  LocalModelLifecycleManager,
} from './LocalModelLifecycleManager';
import { IncrementalSha256 } from '../utils/StreamingSha256';

test('reinstalling the exact verified active model does not fetch model chunks again', async () => {
  const manager = new LocalModelLifecycleManager(new InMemoryModelChunkStorage());
  await manager.initialize();

  const payload = new Uint8Array([3, 1, 4, 1, 5, 9]);
  const sha256Hex = new IncrementalSha256().update(payload).digestHex();
  let fetchCount = 0;
  const request = {
    manifest: {
      modelId: 'test-model',
      modelVersion: '1.0.0',
      architecture: 'FASTCONFORMER_CTC' as const,
      fileName: 'test-model.onnx',
      expectedByteLength: payload.byteLength,
      expectedSha256Hex: sha256Hex,
    },
    stream: {
      supportsRangeResume: true,
      async fetchRange(start: number, end: number): Promise<Uint8Array> {
        fetchCount++;
        return payload.slice(start, end);
      },
    },
    license: 'Apache-2.0',
    sourceOrigin: 'local-file',
  };

  const initialInstall = await manager.installOrUpdateFromStream(request);
  assert.equal(initialInstall.ok, true);
  const initialFetchCount = fetchCount;

  const reinstall = await manager.installOrUpdateFromStream(request);

  assert.equal(reinstall.ok, true);
  assert.equal(fetchCount, initialFetchCount);
});

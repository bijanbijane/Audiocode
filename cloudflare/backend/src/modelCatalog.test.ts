import test from 'node:test';
import assert from 'node:assert/strict';
import {
  handleModelArtifactGet,
  handleModelCatalogGet,
  MODEL_CATALOG_MANIFEST_BODY_FOR_TESTS,
  MODEL_CATALOG_MANIFEST_SIG_FOR_TESTS,
} from './modelCatalog';

test('model catalog routes serve signed manifest and signature', async () => {
  const manifest = handleModelCatalogGet('/api/v1/model-catalog/manifest.json');
  assert.ok(manifest);
  assert.equal(manifest!.status, 200);
  const body = await manifest!.text();
  assert.equal(body, MODEL_CATALOG_MANIFEST_BODY_FOR_TESTS);

  const sig = handleModelCatalogGet('/api/v1/model-catalog/manifest.sig');
  assert.ok(sig);
  assert.equal((await sig!.text()).trim(), MODEL_CATALOG_MANIFEST_SIG_FOR_TESTS);
});

test('model artifact proxy rejects unknown artifact', async () => {
  const res = await handleModelArtifactGet(
    new Request('https://worker.test/api/v1/model-artifacts/nope/1.0.0/model.int8.onnx'),
    '/api/v1/model-artifacts/nope/1.0.0/model.int8.onnx',
  );
  assert.ok(res);
  assert.equal(res!.status, 404);
});

test('model artifact proxy rejects multi-range and requires Range for large files', async () => {
  const multi = await handleModelArtifactGet(
    new Request('https://worker.test/api/v1/model-artifacts/shenava-rizen-fa-fastconformer-int8/1.0.0/model.int8.onnx', {
      headers: { Range: 'bytes=0-1,2-3' },
    }),
    '/api/v1/model-artifacts/shenava-rizen-fa-fastconformer-int8/1.0.0/model.int8.onnx',
  );
  assert.equal(multi!.status, 416);

  const noRange = await handleModelArtifactGet(
    new Request('https://worker.test/api/v1/model-artifacts/shenava-rizen-fa-fastconformer-int8/1.0.0/model.int8.onnx'),
    '/api/v1/model-artifacts/shenava-rizen-fa-fastconformer-int8/1.0.0/model.int8.onnx',
  );
  assert.equal(noRange!.status, 416);
});

test('model artifact proxy streams 206 for a valid 1 MiB-capped range', async () => {
  const res = await handleModelArtifactGet(
    new Request('https://worker.test/api/v1/model-artifacts/shenava-rizen-fa-fastconformer-int8/1.0.0/model.int8.onnx', {
      headers: { Range: 'bytes=0-1023' },
    }),
    '/api/v1/model-artifacts/shenava-rizen-fa-fastconformer-int8/1.0.0/model.int8.onnx',
  );
  assert.ok(res);
  assert.equal(res!.status, 206);
  assert.equal(res!.headers.get('Content-Range'), 'bytes 0-1023/38183269');
  const buf = new Uint8Array(await res!.arrayBuffer());
  assert.equal(buf.byteLength, 1024);
});

test('tokens.txt may be fetched without Range', async () => {
  const res = await handleModelArtifactGet(
    new Request('https://worker.test/api/v1/model-artifacts/shenava-rizen-fa-fastconformer-int8/1.0.0/tokens.txt'),
    '/api/v1/model-artifacts/shenava-rizen-fa-fastconformer-int8/1.0.0/tokens.txt',
  );
  assert.ok(res);
  assert.equal(res!.status, 200);
  const text = await res!.text();
  assert.ok(text.length > 100);
});

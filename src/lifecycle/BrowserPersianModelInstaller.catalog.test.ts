import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installShenavaRizehInBrowser } from './BrowserPersianModelInstaller';
import {
  InMemoryModelChunkStorage,
  LocalModelLifecycleManager,
} from './LocalModelLifecycleManager';

const catalogDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../cloudflare/backend/model-catalog/v1',
);

test('catalog delivery path never POSTs Express prepare when signature is invalid', async () => {
  const raw = fs.readFileSync(path.join(catalogDir, 'manifest.json'));
  const sig = fs.readFileSync(path.join(catalogDir, 'manifest.sig'), 'utf8').trim();
  let prepareCalls = 0;
  const fetchFn: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/api/v1/model-catalog/manifest.json')) {
      return new Response(raw, { status: 200 });
    }
    if (url.endsWith('/api/v1/model-catalog/manifest.sig')) {
      // Flip last character to break signature while remaining base64url-ish.
      const broken = `${sig.slice(0, -1)}${sig.endsWith('A') ? 'B' : 'A'}`;
      return new Response(`${broken}\n`, { status: 200 });
    }
    if (url.includes('/api/v1/local-models/') && (init?.method === 'POST' || url.endsWith('/prepare'))) {
      prepareCalls += 1;
      return new Response(JSON.stringify({ ok: false }), { status: 500 });
    }
    return new Response('missing', { status: 404 });
  };

  const storage = new InMemoryModelChunkStorage();
  const manager = new LocalModelLifecycleManager(storage);
  await manager.initialize();

  const result = await installShenavaRizehInBrowser({
    modelManager: manager,
    fetchFn,
    browserModelDeliveryV2: true,
  });

  assert.equal(prepareCalls, 0);
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, 'MODEL_SIGNATURE_INVALID');
});

test('catalog delivery path uses signed catalog when valid (tokens-only short-circuit after hash fail on empty onnx stream is not required)', async () => {
  const raw = fs.readFileSync(path.join(catalogDir, 'manifest.json'));
  const sig = fs.readFileSync(path.join(catalogDir, 'manifest.sig'), 'utf8');
  const tokensPath =
    '/tmp/rizeh-extract/sherpa-onnx-nemo-ctc-fa-shenava-rizeh-v1.0-non-streaming-int8-2026-06-26/tokens.txt';
  if (!fs.existsSync(tokensPath)) {
    // Environment without extracted fixture: signature path above still covers P0.
    return;
  }
  const tokensBytes = fs.readFileSync(tokensPath);
  let prepareCalls = 0;
  let catalogGets = 0;
  const fetchFn: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/api/v1/model-catalog/manifest.json')) {
      catalogGets += 1;
      return new Response(raw, { status: 200 });
    }
    if (url.endsWith('/api/v1/model-catalog/manifest.sig')) {
      catalogGets += 1;
      return new Response(sig, { status: 200 });
    }
    if (url.includes('/prepare') || (url.includes('/api/v1/local-models/') && init?.method === 'POST')) {
      prepareCalls += 1;
      return new Response('no', { status: 500 });
    }
    if (url.endsWith('/tokens.txt')) {
      return new Response(tokensBytes, { status: 200 });
    }
    if (url.endsWith('/model.int8.onnx')) {
      // Force install to fail after catalog+tokens verification without needing 38MB fixture.
      return new Response(null, { status: 500 });
    }
    return new Response('missing', { status: 404 });
  };

  const storage = new InMemoryModelChunkStorage();
  const manager = new LocalModelLifecycleManager(storage);
  await manager.initialize();
  const result = await installShenavaRizehInBrowser({
    modelManager: manager,
    fetchFn,
    browserModelDeliveryV2: true,
    chunkSizeBytes: 4096,
  });

  assert.equal(prepareCalls, 0);
  assert.ok(catalogGets >= 2);
  assert.equal(result.ok, false);
  // Tokens verified; ONNX range failed via lifecycle/stream error path.
  assert.ok(
    result.errorCode === 'ONNX_STREAM_INSTALL_FAILED' ||
      result.errorCode === 'MODEL_DOWNLOAD_FAILED' ||
      (result.errorMessageEn ?? '').includes('ONNX_RANGE_HTTP_500') ||
      (result.errorCode ?? '').includes('ONNX'),
    `unexpected error ${result.errorCode}: ${result.errorMessageEn}`,
  );
});

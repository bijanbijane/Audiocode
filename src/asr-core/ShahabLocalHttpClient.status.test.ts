import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchShahabRuntimeStatusProbe,
  shouldProbeShahabLocalHttp,
} from './ShahabLocalHttpClient';

test('runtime status probe distinguishes HTTP failure from an unavailable model', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response(JSON.stringify({ error: 'controlled failure' }), {
      status: 500,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const result = await fetchShahabRuntimeStatusProbe({
      locationLike: { hostname: '127.0.0.1', protocol: 'http:' },
    });
    assert.equal(result.status, null);
    assert.equal(result.errorCode, 'HTTP_ERROR');
    assert.match(result.errorFa ?? '', /HTTP 500/);
    assert.equal(fetchCalls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('runtime status probe accepts a valid available status response', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        available: true,
        modelLoaded: true,
        engine: 'SHAHAB_ZIPFORMER_TRANSDUCER',
        modelId: 'shahab-test',
        modelVersion: '1',
        upstreamModelId: 'test',
        runtime: 'shahab-zipformer-onnx-cpu',
        offlineOnlyEnforced: true,
        missingFiles: [],
        integrityError: null,
        sampleAudioAvailable: true,
        activeJobCount: 0,
        lastMetrics: null,
      }),
      {
        status: 200,
        headers: { 'content-type': 'application/json' },
      },
    )) as typeof fetch;

  try {
    const result = await fetchShahabRuntimeStatusProbe({
      locationLike: { hostname: 'localhost', protocol: 'http:' },
    });
    assert.equal(result.errorFa, null);
    assert.equal(result.errorCode, null);
    assert.equal(result.status?.available, true);
    assert.equal(result.status?.modelId, 'shahab-test');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('AUDIT-007: public cloud hosts skip Shahab HTTP probe without fetch', async () => {
  assert.equal(
    shouldProbeShahabLocalHttp({
      hostname: 'audiocode-frontend-staging.example.workers.dev',
      protocol: 'https:',
    }),
    false,
  );

  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response('missing', { status: 404 });
  }) as typeof fetch;

  try {
    const result = await fetchShahabRuntimeStatusProbe({
      locationLike: {
        hostname: 'audiocode-frontend-staging.example.workers.dev',
        protocol: 'https:',
      },
    });
    assert.equal(fetchCalls, 0);
    assert.equal(result.status, null);
    assert.equal(result.errorCode, 'HOST_UNSUPPORTED');
    assert.match(result.errorFa ?? '', /مرورگر محلی|ONNX/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('AUDIT-007: local hosts still allow Shahab HTTP probe', () => {
  assert.equal(
    shouldProbeShahabLocalHttp({ hostname: '127.0.0.1', protocol: 'http:' }),
    true,
  );
});

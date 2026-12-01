import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchShahabRuntimeStatusProbe } from './ShahabLocalHttpClient';

test('runtime status probe distinguishes HTTP failure from an unavailable model', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: 'controlled failure' }), {
      status: 500,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch;

  try {
    const result = await fetchShahabRuntimeStatusProbe();
    assert.equal(result.status, null);
    assert.match(result.errorFa ?? '', /HTTP 500/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('runtime status probe accepts a valid available status response', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({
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
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch;

  try {
    const result = await fetchShahabRuntimeStatusProbe();
    assert.equal(result.errorFa, null);
    assert.equal(result.status?.available, true);
    assert.equal(result.status?.modelId, 'shahab-test');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

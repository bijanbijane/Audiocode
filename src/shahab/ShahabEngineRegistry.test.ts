import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ShahabEngineRegistry,
  createCanonicalShahabEngineRegistry,
} from './ShahabEngineRegistry';
import { projectCoreBpeTokensToTimedWords } from './core/ShahabCoreEngine';

test('canonical SHAHAB registry exposes identities and experimental Zipformer status', () => {
  const registry = createCanonicalShahabEngineRegistry({
    zipformerModelAvailable: false,
    koochikNativeAvailable: true,
  });

  const zipformer = registry.get('persian-zipformer-transducer', '1.0.0-shahab-zipformer-int8');
  assert.equal(zipformer.engineId, 'SHAHAB');
  assert.equal(zipformer.modelId, 'persian-zipformer-transducer');
  assert.equal(zipformer.executionStatus, 'MODEL_NOT_AVAILABLE');
  assert.equal(zipformer.fallbackPolicy, 'ZIPFORMER_EXPERIMENTAL_ONLY');
  assert.equal(zipformer.fallback.destination, 'SHAHAB_KOOCHIK_CTC');

  const koochik = registry.get(
    'Reza2kn/Shenava-Koochik-v1.0-sherpa-onnx',
    '1.0.0-koochik-ctc',
  );
  assert.equal(koochik.executionStatus, 'AVAILABLE');
  assert.equal(koochik.fallbackPolicy, 'KOOCHIK_PRIMARY');
});

test('SHAHAB registry rejects duplicate and missing registrations', () => {
  const registry = new ShahabEngineRegistry();
  const identity = {
    engineId: 'SHAHAB',
    displayName: 'SHAHAB Persian ASR',
    modelId: 'test-model',
    modelVersion: '1.0.0',
    modelHash: null,
    runtimeTarget: 'BROWSER_WASM_CPU',
    capabilities: ['TEST'],
    executionStatus: 'RUNTIME_UNAVAILABLE',
    fallbackPolicy: 'KOOCHIK_PRIMARY',
    fallback: {
      source: 'SHAHAB_KOOCHIK_CTC',
      destination: 'NONE',
      reason: 'test',
      outcome: 'NOT_REQUESTED',
    },
  } as const;

  registry.register(identity);
  assert.throws(
    () => registry.register(identity),
    /SHAHAB_ENGINE_DUPLICATE_REGISTRATION/,
  );
  assert.throws(
    () => registry.get('missing-model', '1.0.0'),
    /SHAHAB_ENGINE_MODEL_NOT_REGISTERED/,
  );
});

test('SHAHAB core never fabricates word timings without matching emission timestamps', () => {
  const words = projectCoreBpeTokensToTimedWords({
    rawText: 'نه نه',
    tokenIds: [1, 2],
    tokenTimestampsSec: [0.2],
    vocab: ['<blk>', '▁نه', '▁نه'],
    chunkOffsetSec: 3,
    chunkDurationSec: 2,
  });
  assert.deepEqual(words, []);

  const valid = projectCoreBpeTokensToTimedWords({
    rawText: 'نه نه',
    tokenIds: [1, 2],
    tokenTimestampsSec: [0.2, 0.7],
    vocab: ['<blk>', '▁نه', '▁نه'],
    chunkOffsetSec: 3,
    chunkDurationSec: 2,
  });
  assert.equal(valid.length, 2);
  assert.ok(valid.every((word) => word.startSec >= 3 && word.endSec <= 5));
});

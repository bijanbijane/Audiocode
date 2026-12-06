import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ShahabEngineRegistry,
  createCanonicalShahabEngineRegistry,
} from './ShahabEngineRegistry';
import { projectCoreBpeTokensToTimedWords } from './core/ShahabCoreEngine';
import { SHAHABFrozenModelAdapter } from './ShahabZipformerEngine';

test('canonical SHAHAB registry exposes identities and experimental Zipformer status', () => {
  const registry = createCanonicalShahabEngineRegistry({
    zipformerModelAvailable: false,
    rizehNativeAvailable: true,
    koochikNativeAvailable: true,
  });

  const zipformer = registry.get('persian-zipformer-transducer', '1.0.0-shahab-zipformer-int8');
  assert.equal(zipformer.engineId, 'SHAHAB');
  assert.equal(zipformer.modelId, 'persian-zipformer-transducer');
  assert.equal(zipformer.executionStatus, 'MODEL_NOT_AVAILABLE');
  assert.equal(zipformer.fallbackPolicy, 'ZIPFORMER_EXPERIMENTAL_ONLY');
  assert.equal(zipformer.fallback.destination, 'SHAHAB_RIZEH_CTC');
  assert.equal(zipformer.fallback.outcome, 'NOT_REQUESTED');

  const rizeh = registry.get('Reza2kn/Shenava-Rizeh', '1.0.0-rizeh-int8');
  assert.equal(rizeh.executionStatus, 'AVAILABLE');
  assert.equal(rizeh.fallbackPolicy, 'RIZEH_PRIMARY');

  const koochik = registry.get(
    'Reza2kn/Shenava-Koochik-v1.0-sherpa-onnx',
    '1.0.0-koochik-ctc',
  );
  assert.equal(koochik.executionStatus, 'AVAILABLE');
  assert.equal(koochik.fallbackPolicy, 'KOOCHIK_EXPLICIT');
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
    fallbackPolicy: 'KOOCHIK_EXPLICIT',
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

test('SHAHAB model integrity cache invalidates same-size tampering with restored mtime', () => {
  const modelDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shahab-integrity-cache-'));
  try {
    const originals = {
      'encoder.int8.onnx': 'ENCODER!',
      'decoder.int8.onnx': 'DECODER!',
      'joiner.int8.onnx': 'JOINER!!',
      'tokens.txt': 'TOKENS!!',
    } as const;

    for (const [fileName, content] of Object.entries(originals)) {
      fs.writeFileSync(path.join(modelDir, fileName), content);
    }
    const hash = (content: string) =>
      crypto.createHash('sha256').update(content).digest('hex');
    const adapter = new SHAHABFrozenModelAdapter({
      modelDir,
      expectedHashes: {
        encoder: hash(originals['encoder.int8.onnx']),
        decoder: hash(originals['decoder.int8.onnx']),
        joiner: hash(originals['joiner.int8.onnx']),
        tokens: hash(originals['tokens.txt']),
      },
    });

    assert.equal(adapter.inspectModelIntegrityCached().available, true);

    const encoderPath = path.join(modelDir, 'encoder.int8.onnx');
    const originalStat = fs.statSync(encoderPath);
    fs.writeFileSync(encoderPath, 'TAMPERED');
    fs.utimesSync(encoderPath, originalStat.atime, originalStat.mtime);

    const probe = adapter.inspectModelIntegrityCached();
    assert.equal(probe.available, false);
    assert.ok(probe.mismatches.some((entry) => entry.includes('encoder.int8.onnx')));
  } finally {
    fs.rmSync(modelDir, { recursive: true, force: true });
  }
});


test('Koochik remains explicit and cannot substitute for missing Rizeh v1', () => {
  const registry = createCanonicalShahabEngineRegistry({
    zipformerModelAvailable: false,
    rizehNativeAvailable: false,
    koochikNativeAvailable: true,
  });

  const rizeh = registry.get('Reza2kn/Shenava-Rizeh', '1.0.0-rizeh-int8');
  assert.equal(rizeh.executionStatus, 'MODEL_NOT_AVAILABLE');
  assert.equal(rizeh.fallbackPolicy, 'RIZEH_PRIMARY');

  const koochik = registry.get(
    'Reza2kn/Shenava-Koochik-v1.0-sherpa-onnx',
    '1.0.0-koochik-ctc',
  );
  assert.equal(koochik.executionStatus, 'AVAILABLE');
  assert.equal(koochik.fallbackPolicy, 'KOOCHIK_EXPLICIT');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertNoKoochikScoreMislabel,
  evaluateRizehQualityGate,
  rizehProductCapabilitySummary,
} from './RizehQualityGate';

test('AC-07-002 Path B: missing artifact → NOT_VERIFIED; full claim → BLOCKED', () => {
  assert.equal(evaluateRizehQualityGate({}).status, 'NOT_VERIFIED');
  assert.equal(
    evaluateRizehQualityGate({ claimFullOrProductionReady: true }).status,
    'BLOCKED',
  );
});

test('AC-07-002: complete Rizeh artifact → VERIFIED', () => {
  const artifact = {
    schemaVersion: 1 as const,
    modelId: 'sherpa-onnx-nemo-ctc-fa-shenava-rizeh',
    modelHashOrRevision: 'abc',
    runtimeVersion: 'v2.0.2',
    device: 'cpu',
    corpusId: 'fleurs',
    corpusSplit: 'fa_ir/test',
    protocolId: 'shahab-fleurs-v1',
    normalization: 'persian-norm-v1',
    sampleCount: 871,
    rawWER: 0.12,
    rawCER: 0.05,
    normalizedWER: 0.1,
    normalizedCER: 0.04,
    RTF: 0.3,
    createdAt: new Date().toISOString(),
    gitSha: 'deadbeef',
  };
  assert.equal(evaluateRizehQualityGate({ artifact }).status, 'VERIFIED');
});

test('AC-07-002: product capability is NOT_VERIFIED', () => {
  const cap = rizehProductCapabilitySummary();
  assert.equal(cap.qualityStatus, 'NOT_VERIFIED');
  assert.equal(cap.fullBenchmarkAvailable, false);
});

test('AC-07-002: Grep anti-mislabel on README/docs snippets', () => {
  assert.doesNotThrow(() => assertNoKoochikScoreMislabel('Rizeh is the Persian default.'));
  assert.throws(() => assertNoKoochikScoreMislabel('Rizeh WER = Koochik score'));
  // Scan key product docs for obvious mislabel patterns when present.
  const roots = [
    path.join(process.cwd(), 'README.md'),
    path.join(process.cwd(), 'docs/shahab/SHAHAB_PRODUCT_ROADMAP.md'),
  ];
  for (const file of roots) {
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, 'utf8');
    // Soft check: block only explicit "Rizeh ... Koochik" attribution sentences.
    assert.doesNotThrow(() => {
      if (/Rizeh[^\n]{0,60}Koochik[^\n]{0,40}WER/i.test(text)) {
        assertNoKoochikScoreMislabel(text);
      }
    });
  }
});

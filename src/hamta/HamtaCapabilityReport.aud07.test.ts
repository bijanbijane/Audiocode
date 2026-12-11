import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDefaultHamtaCapabilityReport } from './HamtaAlignmentEngine';

test('AC-07-008: no runtime → UNKNOWN not Zipformer', () => {
  const report = buildDefaultHamtaCapabilityReport({});
  assert.equal(report.activeAsrModelId, 'UNKNOWN');
  assert.equal(report.activeAsrArchitecture, 'UNKNOWN');
  assert.doesNotMatch(report.activeAsrModelId, /zipformer/i);
});

test('AC-07-008: Rizeh override matches manifest identity', () => {
  const report = buildDefaultHamtaCapabilityReport({
    activeAsrModelId: 'sherpa-onnx-nemo-ctc-fa-shenava-rizeh',
    activeAsrArchitecture: 'FastConformer-CTC',
    activeAsrModelRevision: 'rizeh-v1',
    activeAsrFrameStrideMs: 40,
  });
  assert.equal(report.activeAsrModelId, 'sherpa-onnx-nemo-ctc-fa-shenava-rizeh');
  assert.equal(report.activeAsrArchitecture, 'FastConformer-CTC');
});

test('AC-07-008: Zipformer experimental only when explicitly overridden', () => {
  const report = buildDefaultHamtaCapabilityReport({
    activeAsrModelId: 'ramin-mahmoodi/persian-zipformer-asr',
    activeAsrArchitecture: 'zipformer2',
  });
  assert.equal(report.activeAsrModelId, 'ramin-mahmoodi/persian-zipformer-asr');
});

test('AC-07-008: Whisper override preserved', () => {
  const report = buildDefaultHamtaCapabilityReport({
    activeAsrModelId: 'whisper-large-v3-turbo',
    activeAsrArchitecture: 'whisper',
  });
  assert.equal(report.activeAsrModelId, 'whisper-large-v3-turbo');
});

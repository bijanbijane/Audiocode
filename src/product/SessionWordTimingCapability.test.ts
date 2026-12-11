import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildCtcEvidenceFromVerifiedAsrFrames } from '../hamta/AsrToHamtaEvidenceHandoff.ts';
import { WORD_ALIGNMENT_CAPABILITY } from './WordAlignmentCapability.ts';
import { resolveSessionWordTimingCapability } from './SessionWordTimingCapability.ts';

describe('SessionWordTimingCapability', () => {
  it('never flips product supportsWordTimestamps even with CTC evidence', () => {
    const evidence = buildCtcEvidenceFromVerifiedAsrFrames({
      logProbsPerFrame: [Float32Array.from([-0.1, -2, -3])],
      frameStrideSec: 0.04,
      blankId: 2,
      vocabulary: ['ا', 'ب', '<blk>'],
      vocabKind: 'char',
      modelId: 'fc',
      modelRevision: '1',
      runtime: 'BROWSER_ONNX',
    });
    const cap = resolveSessionWordTimingCapability({
      architecture: 'FASTCONFORMER_CTC',
      runtimeTarget: 'BROWSER_WASM_CPU',
      ctcEvidence: evidence,
      windowCount: 1,
    });
    assert.equal(cap.productSupportsWordTimestamps, false);
    assert.equal(cap.productSupportsWordTimestamps, WORD_ALIGNMENT_CAPABILITY.supportsWordTimestamps);
    assert.equal(cap.mayProduceWordLevelThisSession, true);
    assert.equal(cap.mode, 'SESSION_CTC_WORD_LEVEL_ELIGIBLE');
  });

  it('blocks multi-window FastConformer even if CTC frames exist', () => {
    const evidence = buildCtcEvidenceFromVerifiedAsrFrames({
      logProbsPerFrame: [Float32Array.from([-0.1, -2, -3])],
      frameStrideSec: 0.04,
      blankId: 2,
      vocabulary: ['ا', 'ب', '<blk>'],
      vocabKind: 'char',
      modelId: 'fc',
      modelRevision: '1',
      runtime: 'BROWSER_ONNX',
    });
    const cap = resolveSessionWordTimingCapability({
      architecture: 'FASTCONFORMER_CTC',
      runtimeTarget: 'BROWSER_WASM_CPU',
      ctcEvidence: evidence,
      windowCount: 3,
    });
    assert.equal(cap.mayProduceWordLevelThisSession, false);
    assert.equal(cap.mode, 'SESSION_CTC_PRESENT_BUT_UNHANDOFFABLE');
  });

  it('keeps Sherpa / missing CTC on honest segment-only session mode', () => {
    const sherpa = resolveSessionWordTimingCapability({
      architecture: 'zipformer',
      runtimeTarget: 'NATIVE_COMPANION_CPU',
      modelId: 'sherpa-onnx',
    });
    assert.equal(sherpa.mayProduceWordLevelThisSession, false);
    assert.equal(sherpa.asrPath.mayAutoHandoffToHamta, false);

    const missing = resolveSessionWordTimingCapability({
      architecture: 'FASTCONFORMER_CTC',
      runtimeTarget: 'BROWSER_WASM_CPU',
      windowCount: 1,
    });
    assert.equal(missing.mayProduceWordLevelThisSession, false);
    assert.equal(missing.mode, 'SESSION_SEGMENT_ONLY');
  });
});

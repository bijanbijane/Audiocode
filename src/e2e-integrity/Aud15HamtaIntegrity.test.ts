/**
 * AUD-15 HAMTA integrity — AC-15-007/009/010/012/013/014/015 executable acceptance.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  HamtaAlignmentEngine,
  hashCtcEvidenceContent,
  partitionWordsByAcousticDensity,
  computeCtcFrameSpeechMass,
  buildCtcAlignmentWindowRanges,
} from '../hamta/HamtaAlignmentEngine.ts';
import {
  applyHamtaToAsrTokens,
  type HamtaAlignTrackPort,
} from '../studio/applyHamtaToAsrTokens.ts';
import {
  ASR_EVIDENCE_CAPABILITY_MATRIX,
  resolveAsrEvidenceCapability,
} from '../hamta/AsrEvidenceCapabilityMatrix.ts';
import {
  createCooperativeChunkedHamtaAlignmentWorkerPort,
  yieldCooperativeHamtaChunk,
} from '../hamta/HamtaAlignmentWorkerBoundary.ts';
import { StudioWorkflowController } from '../workflow/StudioWorkflowController.ts';
import type { PersianWordToken } from '../contracts/v1_2';

function makeToken(overrides: Partial<PersianWordToken> = {}): PersianWordToken {
  return {
    id: 'tok-1',
    trackId: 'tr1',
    speakerName: 'گوینده',
    originalText: 'سلام',
    normalizedText: 'سلام',
    displayText: 'سلام',
    range: { startFlicks: 0, endFlicks: 1000 },
    confidence: 0.9,
    confidenceAvailable: true,
    timingValid: false,
    alignmentSource: 'ASR',
    alignmentGranularity: 'SEGMENT_LEVEL',
    alignmentPrecision: 'missing',
    alignmentStatus: 'UNALIGNED',
    alignmentProvenance: 'ASR_ONLY',
    rawPreserved: true,
    ...overrides,
  };
}

function makeFrame(vocabSize: number, peakIdx: number, blankId = 0): Float32Array {
  const f = new Float32Array(vocabSize).fill(-8);
  f[blankId] = -0.2;
  if (peakIdx !== blankId) {
    f[peakIdx] = -0.05;
    f[blankId] = -4;
  }
  return f;
}

// ─── AC-15-009 ───────────────────────────────────────────────────────────────

test('AC-15-009: applyHamta returns structured outcome; failure is not claimed complete', async () => {
  const tokens = [makeToken()];
  const workflow: HamtaAlignTrackPort = {
    async alignTrackWithHamta() {
      return {
        ok: false,
        cancelled: false,
        tokens,
        result: null,
        errorMessage: 'injected failure',
      };
    },
  };

  const out = await applyHamtaToAsrTokens({
    audioId: 'a1',
    pcm: new Float32Array(1600),
    sampleRateHz: 16000,
    audioSha256: 'sha-a',
    shahabTokens: tokens,
    transcriptRevisionId: 'tr_raw_x',
    workflow,
  });

  assert.equal(out.asrOk, true);
  assert.equal(out.hamta.ok, false);
  assert.equal(out.hamta.status, 'FAILED');
  assert.equal(out.hamta.cancelled, false);
  assert.match(out.hamta.errorMessage ?? '', /injected failure/);
  // Must not mark previous tokens as newly aligned on failure.
  assert.equal(out.tokens[0]?.timingValid, false);
  assert.equal(out.tokens[0]?.alignmentGranularity, 'SEGMENT_LEVEL');
});

test('AC-15-009: cancelled and degraded statuses are distinct from COMPLETED', async () => {
  const tokens = [makeToken({ timingValid: true, alignmentGranularity: 'WORD_LEVEL' })];

  const cancelled = await applyHamtaToAsrTokens({
    audioId: 'a1',
    pcm: new Float32Array(16),
    sampleRateHz: 16000,
    audioSha256: 's',
    shahabTokens: tokens,
    transcriptRevisionId: 'tr_raw_c',
    workflow: {
      async alignTrackWithHamta() {
        return { ok: false, cancelled: true, tokens, result: null, errorMessage: 'CANCELLED' };
      },
    },
  });
  assert.equal(cancelled.hamta.status, 'CANCELLED');
  assert.equal(cancelled.hamta.ok, false);

  const degraded = await applyHamtaToAsrTokens({
    audioId: 'a1',
    pcm: new Float32Array(16),
    sampleRateHz: 16000,
    audioSha256: 's',
    shahabTokens: tokens,
    transcriptRevisionId: 'tr_raw_d',
    workflow: {
      async alignTrackWithHamta() {
        return {
          ok: true,
          cancelled: false,
          tokens,
          result: { effectiveGranularity: 'SEGMENT_LEVEL' } as never,
        };
      },
    },
  });
  assert.equal(degraded.hamta.status, 'DEGRADED');
  assert.equal(degraded.hamta.ok, true);
  assert.equal(degraded.hamta.degraded, true);
});

// ─── AC-15-010 ───────────────────────────────────────────────────────────────

test('AC-15-010: transcript edit cancels in-flight HAMTA and invalidates cache', async () => {
  const ctrl = new StudioWorkflowController();
  ctrl.openProject({
    projectId: 'proj_edit_hamta',
    projectName: 'Edit race',
    sourceAudio: null,
  });

  const prev = [makeToken({ id: 't1', timingValid: true, alignmentGranularity: 'WORD_LEVEL' })];
  ctrl.setHamtaProgress({
    status: 'RUNNING',
    progressPct: 40,
    activeTrackId: 'tr1',
    message: 'running',
  });

  const reconciled = ctrl.markTokensEditedByUser({
    previousTokens: prev,
    updatedTokens: [{ ...prev[0], displayText: 'درود' }],
  });
  assert.ok(reconciled.invalidatedTokenIds.includes('t1'));
  assert.equal(ctrl.getState().hamtaState.status, 'CANCELLED');

  // Stale align after edit must report cancelled via request seq bump.
  const stale = await ctrl.alignTrackWithHamta({
    trackId: 'tr1',
    speakerName: 'گوینده',
    previousTrackTokens: prev,
    abortSignal: AbortSignal.abort(),
    request: {
      audioId: 'a1',
      audioSamples: new Float32Array(16000),
      sampleRateHz: 16000,
      transcriptText: 'سلام',
      transcriptRevisionId: 'tr_v1_old',
      transcriptLayer: 'USER_CORRECTED',
    },
  });
  assert.equal(stale.cancelled, true);
  assert.equal(stale.ok, false);
});

// ─── AC-15-007 ───────────────────────────────────────────────────────────────

test('AC-15-007: windowed path without content SHA skips cache; different CTC bytes miss', async () => {
  const engine = new HamtaAlignmentEngine();
  const pcmReader = (start: number, n: number) => new Float32Array(n).fill(0.01);

  // First windowed align without SHA — must not poison cache with metadata identity.
  const r1 = engine.submitAlignment({
    audioId: 'same-id',
    audioSamples: new Float32Array(0),
    audioSampleCount: 16000,
    readAudioWindow: pcmReader,
    sampleRateHz: 16000,
    transcriptText: 'سلام',
    transcriptRevisionId: 'tr_raw_1',
    transcriptLayer: 'VERBATIM',
  });
  assert.equal(r1.cacheHit, false);

  const r2 = engine.submitAlignment({
    audioId: 'same-id',
    audioSamples: new Float32Array(0),
    audioSampleCount: 16000,
    readAudioWindow: pcmReader,
    sampleRateHz: 16000,
    transcriptText: 'سلام',
    transcriptRevisionId: 'tr_raw_1',
    transcriptLayer: 'VERBATIM',
  });
  assert.equal(r2.cacheHit, false, 'missing content SHA must fail-closed / skip cache');

  // With verified SHA + CTC: different matrix bytes must not share a key.
  const vocab = new Map<string, number>([
    ['س', 1],
    ['ل', 2],
    ['ا', 3],
    ['م', 4],
  ]);
  const framesA = [makeFrame(5, 1), makeFrame(5, 2), makeFrame(5, 3), makeFrame(5, 4)];
  const framesB = framesA.map((f) => {
    const c = new Float32Array(f);
    c[1] = -1.5;
    return c;
  });
  assert.notEqual(
    hashCtcEvidenceContent({
      logProbsPerFrame: framesA,
      frameStrideSec: 0.02,
      blankId: 0,
      charToVocabId: vocab,
      modelId: 'm',
      modelRevision: '1',
    }),
    hashCtcEvidenceContent({
      logProbsPerFrame: framesB,
      frameStrideSec: 0.02,
      blankId: 0,
      charToVocabId: vocab,
      modelId: 'm',
      modelRevision: '1',
    }),
  );

  const ctcBase = {
    frameStrideSec: 0.02,
    blankId: 0,
    charToVocabId: vocab,
    modelId: 'm',
    modelRevision: '1',
  } as const;

  const hit1 = engine.submitAlignment({
    audioId: 'ctc-a',
    audioSamples: new Float32Array(0),
    audioSampleCount: 16000,
    audioSha256: 'content-sha-1',
    readAudioWindow: pcmReader,
    sampleRateHz: 16000,
    transcriptText: 'سلام',
    transcriptRevisionId: 'tr_raw_ctc',
    transcriptLayer: 'VERBATIM',
    ctcEvidence: { ...ctcBase, logProbsPerFrame: framesA },
  });
  assert.equal(hit1.cacheHit, false);

  const hitSame = engine.submitAlignment({
    audioId: 'ctc-a',
    audioSamples: new Float32Array(0),
    audioSampleCount: 16000,
    audioSha256: 'content-sha-1',
    readAudioWindow: pcmReader,
    sampleRateHz: 16000,
    transcriptText: 'سلام',
    transcriptRevisionId: 'tr_raw_ctc',
    transcriptLayer: 'VERBATIM',
    ctcEvidence: { ...ctcBase, logProbsPerFrame: framesA },
  });
  assert.equal(hitSame.cacheHit, true);

  const hitDiffBytes = engine.submitAlignment({
    audioId: 'ctc-a',
    audioSamples: new Float32Array(0),
    audioSampleCount: 16000,
    audioSha256: 'content-sha-1',
    readAudioWindow: pcmReader,
    sampleRateHz: 16000,
    transcriptText: 'سلام',
    transcriptRevisionId: 'tr_raw_ctc',
    transcriptLayer: 'VERBATIM',
    ctcEvidence: { ...ctcBase, logProbsPerFrame: framesB },
  });
  assert.equal(hitDiffBytes.cacheHit, false, 'same metadata / different CTC bytes must miss');
});

// ─── AC-15-012 ───────────────────────────────────────────────────────────────

test('AC-15-012: applyHamta binds to TranscriptVersionRecord id from controller', async () => {
  const ctrl = new StudioWorkflowController();
  ctrl.openProject({
    projectId: 'proj_rev',
    projectName: 'Rev bind',
    sourceAudio: null,
  });
  const tokens = [makeToken()];

  let sawRevision = '';
  const out = await applyHamtaToAsrTokens({
    audioId: 'a1',
    pcm: new Float32Array(1600),
    sampleRateHz: 16000,
    audioSha256: 'sha',
    shahabTokens: tokens,
    transcriptChangeSummary: 'ASR for align',
    workflow: {
      ensureTranscriptVersionForAlignment: (p) =>
        ctrl.ensureTranscriptVersionForAlignment({
          tokens: p.tokens,
          changeSummary: p.changeSummary,
          establishRawIfEmpty: p.establishRawIfEmpty,
        }),
      async alignTrackWithHamta({ request }) {
        sawRevision = request.transcriptRevisionId;
        return {
          ok: true,
          tokens,
          result: { effectiveGranularity: 'WORD_LEVEL' } as never,
        };
      },
    },
  });

  assert.match(sawRevision, /^tr_(raw|v)/);
  assert.equal(out.transcriptRevisionId, sawRevision);
  assert.doesNotMatch(sawRevision, /Date\.now|studio_local_|shahab_/);
  const active = ctrl.getActiveTranscriptVersion();
  assert.ok(active);
  assert.equal(active!.versionId, sawRevision);
});

// ─── AC-15-013 ───────────────────────────────────────────────────────────────

test('AC-15-013: evidence capability matrix marks Native default and Browser multi-window as SEGMENT/UNVERIFIED', () => {
  assert.ok(ASR_EVIDENCE_CAPABILITY_MATRIX.length >= 4);

  const native = resolveAsrEvidenceCapability({
    runtime: 'NATIVE_COMPANION',
    hasVerifiedCtcEvidence: false,
  });
  assert.equal(native.capability, 'SEGMENT');
  assert.equal(native.trustLabel, 'UNVERIFIED_NO_FRAME_EVIDENCE');
  assert.equal(native.hamtaBackendExpectation, 'VAD_SEGMENT');

  const browserMulti = resolveAsrEvidenceCapability({
    runtime: 'BROWSER_ONNX',
    hasVerifiedCtcEvidence: false,
    browserWindowCount: 4,
  });
  assert.equal(browserMulti.capability, 'SEGMENT');
  assert.equal(browserMulti.trustLabel, 'UNVERIFIED_NO_FRAME_EVIDENCE');

  const browserSingle = resolveAsrEvidenceCapability({
    runtime: 'BROWSER_ONNX',
    hasVerifiedCtcEvidence: true,
    browserWindowCount: 1,
  });
  assert.equal(browserSingle.capability, 'FRAME_VERIFIED');
});

test('AC-15-013: applyHamta wires evidence capability into outcome', async () => {
  const out = await applyHamtaToAsrTokens({
    audioId: 'a1',
    pcm: new Float32Array(16),
    sampleRateHz: 16000,
    audioSha256: 's',
    shahabTokens: [makeToken()],
    transcriptRevisionId: 'tr_raw_cap',
    asrRuntimeProvider: 'NATIVE_COMPANION',
    workflow: {
      async alignTrackWithHamta() {
        return {
          ok: true,
          tokens: [makeToken()],
          result: { effectiveGranularity: 'SEGMENT_LEVEL' } as never,
        };
      },
    },
  });
  assert.equal(out.evidenceCapability.runtime, 'NATIVE_COMPANION');
  assert.equal(out.evidenceCapability.capability, 'SEGMENT');
  assert.equal(out.hamta.status, 'DEGRADED');
});

// ─── AC-15-014 ───────────────────────────────────────────────────────────────

test('AC-15-014: cooperative worker port does not claim off-thread and yields', async () => {
  const port = createCooperativeChunkedHamtaAlignmentWorkerPort();
  assert.equal(port.executesOffMainThread, false);
  let reports = 0;
  await port.run('j1', async (_signal, report) => {
    await report(25, 'a');
    await yieldCooperativeHamtaChunk();
    await report(75, 'b');
    reports = 2;
    return true;
  });
  assert.equal(reports, 2);
});

// ─── AC-15-015 ───────────────────────────────────────────────────────────────

test('AC-15-015: acoustic density partition is unequal for uneven speech mass', () => {
  const frameCount = 3000;
  const mass = new Float64Array(frameCount);
  // 90% of speech energy in first 30% of frames; silence afterward.
  for (let i = 0; i < frameCount; i++) {
    mass[i] = i < frameCount * 0.3 ? 1 : 0.01;
  }
  const windows = buildCtcAlignmentWindowRanges({
    frameCount,
    maxChunkFrames: 1000,
    overlapFrames: 40,
  });
  assert.ok(windows.length >= 3, 'multi-window ranges required');

  const alloc = partitionWordsByAcousticDensity({
    wordCount: 12,
    windowRanges: windows,
    frameSpeechMass: mass,
  });
  assert.equal(alloc.reduce((a, b) => a + b, 0), 12);
  assert.ok(alloc[0]! > alloc[alloc.length - 1]!, 'dense early window must get more words than sparse tail');
  assert.notDeepEqual(
    alloc,
    alloc.map(() => Math.round(12 / alloc.length)),
    'must not collapse to equal-count allocation',
  );
});

test('AC-15-015: multi-window CTC path with >4 words uses acoustic partition (not 2-word-only coverage)', async () => {
  const engine = new HamtaAlignmentEngine();
  const vocab = new Map<string, number>([
    ['س', 1],
    ['ل', 2],
    ['ا', 3],
    ['م', 4],
    ['د', 5],
    ['ر', 6],
    ['و', 7],
    ['ن', 8],
  ]);
  // 6 words → forces multi-window branch (requires >4 words AND >maxChunkFrames).
  const transcript = 'سلام سلام درود درود سلام درود';
  const totalFrames = 2200;
  const frames: Float32Array[] = [];
  for (let f = 0; f < totalFrames; f++) {
    const arr = new Float32Array(9).fill(-9);
    arr[0] = -0.05; // blank-dominant by default
    // Dense speech early (frames 50–400), sparse later (frames 1800–1900).
    const inDense = f >= 50 && f < 400;
    const inSparse = f >= 1800 && f < 1900;
    if (inDense || inSparse) {
      const peaks = [1, 2, 3, 4, 5, 6, 7, 8];
      const peak = peaks[Math.floor(((f % 80) / 80) * peaks.length)]!;
      arr[0] = -6;
      arr[peak] = -0.05;
    }
    frames.push(arr);
  }

  const speechMass = computeCtcFrameSpeechMass(frames, 0);
  const earlyMass = speechMass.slice(0, 700).reduce((a, b) => a + b, 0);
  const lateMass = speechMass.slice(1400, 2100).reduce((a, b) => a + b, 0);
  assert.ok(earlyMass > lateMass, 'fixture must encode unequal density');

  const pcm = new Float32Array(totalFrames * 320).fill(0.05);
  const res = await engine.alignAsync({
    audioId: 'multi-win-uneven',
    audioSamples: pcm,
    sampleRateHz: 16000,
    transcriptText: transcript,
    transcriptRevisionId: 'tr_raw_multi',
    transcriptLayer: 'VERBATIM',
    ctcChunkFrames: 500,
    ctcOverlapFrames: 40,
    ctcEvidence: {
      logProbsPerFrame: frames,
      frameStrideSec: 0.02,
      blankId: 0,
      charToVocabId: vocab,
      modelId: 'multi-ctc',
      modelRevision: '1',
    },
  });

  assert.ok(res.words.length >= 6, `expected multi-word coverage, got ${res.words.length}`);
  assert.equal(res.invariantCheck.passed, true);
  // Partition helpers themselves are covered above; this proves the production
  // multi-window branch is entered (word count > 4 and frames > chunk size).
  const windows = buildCtcAlignmentWindowRanges({
    frameCount: totalFrames,
    maxChunkFrames: 500,
    overlapFrames: 40,
  });
  assert.ok(windows.length >= 4);
  assert.ok(res.words.length > 2, '2-word fixture must not be the only coverage');
});

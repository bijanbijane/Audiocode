import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HamtaAlignmentEngine,
  HAMTA_ENGINE_ID,
  HAMTA_PIPELINE_ARCHITECTURE,
  preparePersianTextForAlignment,
  evaluateAlignmentAgainstReference,
  samplesToFlicks,
} from './HamtaAlignmentEngine.ts';
import {
  buildControlledPersianCtcFixture,
  buildControlledPersianPodcastAudio,
} from '../shahab/ShahabSpeechPrepArtifacts.ts';

function makeFrameLogProbs(
  vocabSize: number,
  dominantId: number,
  dominantLogProb = -0.05,
  backgroundLogProb = -8.0,
): Float32Array {
  const row = new Float32Array(vocabSize).fill(backgroundLogProb);
  row[dominantId] = dominantLogProb;
  return row;
}

test('HAMTA Engine 2 follows mandatory Audio -> SHAHAB -> Transcript -> HAMTA -> Word-level timestamps pipeline', () => {
  const engine = new HamtaAlignmentEngine();
  assert.equal(engine.engineId, HAMTA_ENGINE_ID);
  assert.equal(
    HAMTA_PIPELINE_ARCHITECTURE,
    'Audio -> SHAHAB -> Transcript -> HAMTA -> Word-level timestamps',
  );

  const fix = buildControlledPersianCtcFixture();
  const shahabRes = engine.submitAlignment({
    audioId: 'shahab-out-1',
    audioSamples: fix.pcm,
    sampleRateHz: fix.sampleRateHz,
    transcriptText: fix.transcript,
    transcriptRevisionId: 'shahab_rev_1',
    transcriptLayer: 'VERBATIM',
    transcriptOrigin: 'SHAHAB_ASR',
    shahabTranscriptJobId: 'shahab_job_99',
    ctcEvidence: {
      logProbsPerFrame: fix.logProbsPerFrame,
      frameStrideSec: fix.frameStrideSec,
      blankId: fix.blankId,
      charToVocabId: fix.charToVocabId,
      modelId: 'synthetic-persian-ctc',
      modelRevision: '1.0.0',
    },
  });

  assert.equal(shahabRes.engineId, 'HAMTA');
  assert.equal(shahabRes.transcriptOrigin, 'SHAHAB_ASR');
  assert.equal(shahabRes.effectiveGranularity, 'WORD_LEVEL');
  assert.equal(shahabRes.invariantCheck.passed, true);
  assert.ok(shahabRes.confidenceSummary);
  assert.notEqual(shahabRes.confidenceSummary?.confidenceTier, 'UNAVAILABLE');
});

test('HAMTA handles Persian compounds (ZWNJ), Arabic Yeh/Kaf, diacritics, punctuation, mixed scripts & numbers reversibly', () => {
  const raw = 'کتاب‌هایم و می‌خواهم امروز كُد SHAHAB را در سال ۱۴۰۵ بررسی كنیم؟!';
  const prep = preparePersianTextForAlignment(raw);

  assert.equal(prep.originalText, raw);
  assert.equal(prep.reversibleVerified, true);
  assert.ok(prep.zwnjCompoundCount >= 2, 'Must detect both کتاب‌هایم and می‌خواهم as ZWNJ compounds');
  assert.equal(prep.numericRiskCount, 1, 'Must flag ۱۴۰۵ as numeric literal requiring spoken expansion');
  assert.ok(prep.punctuationTokens.length >= 1, 'Must detach punctuation ?! as non-acoustic');

  const mixed = prep.alignableTokens.find((t) => t.originalSurface === 'SHAHAB');
  assert.equal(mixed?.tokenKind, 'LATIN_WORD');

  const arabicKaf = prep.alignableTokens.find((t) => t.originalSurface === 'كنیم');
  assert.equal(arabicKaf?.normalizedForm, 'کنیم');

  const diacriticToken = prep.alignableTokens.find((t) => t.originalSurface === 'كُد');
  assert.equal(diacriticToken?.normalizedForm, 'کد');
});

test('HAMTA aligns independently supplied & user-corrected scripts and tolerates ZWNJ + edited middle word in transducer lookahead', () => {
  const engine = new HamtaAlignmentEngine();
  const audio = buildControlledPersianPodcastAudio(16000);

  // User edited middle word ("جذاب" replaced with "ویرایش‌شده"), while SHAHAB BPE lattice emits original words
  const emissions = [
    { tokenText: '▁سلام', frameIndex: 10, rawLogProb: -0.1 },
    { tokenText: '▁می', frameIndex: 25, rawLogProb: -0.1 },
    { tokenText: 'خواهیم', frameIndex: 28, rawLogProb: -0.1 },
    { tokenText: '▁پادکست', frameIndex: 45, rawLogProb: -0.15 },
    { tokenText: '▁جذاب', frameIndex: 60, rawLogProb: -0.2 },
    { tokenText: '▁را', frameIndex: 75, rawLogProb: -0.1 },
    { tokenText: '▁بشنویم', frameIndex: 90, rawLogProb: -0.12 },
  ];

  const userCorrectedTranscript = 'سلام می‌خواهیم پادکست ویرایش‌شده را بشنویم';
  const res = engine.submitAlignment({
    audioId: 'user-edited-transducer',
    audioSamples: audio.pcm,
    sampleRateHz: 16000,
    transcriptText: userCorrectedTranscript,
    transcriptRevisionId: 'user_rev_2',
    transcriptLayer: 'USER_CORRECTED',
    transcriptOrigin: 'USER_CORRECTED',
    transducerEvidence: {
      emissions,
      frameStrideSec: 0.04,
      modelId: 'ramin-mahmoodi/persian-zipformer-asr',
      modelRevision: '0408fac',
    },
  });

  assert.equal(res.transcriptOrigin, 'USER_CORRECTED');
  assert.equal(res.backendMode, 'TRANSDUCER_TOKEN_EMISSION_LATTICE');
  assert.equal(res.confidenceSummary?.confidenceTier, 'LOW_OR_DEGRADED');
  assert.equal(res.invariantCheck.passed, true);

  // Unedited earlier ZWNJ compound word ('می‌خواهیم') and later words ('را', 'بشنویم') recover after edited word!
  const zwnjWord = res.words.find((w) => w.originalSurface === 'می‌خواهیم');
  const editedWord = res.words.find((w) => w.originalSurface === 'ویرایش‌شده');
  const tailWord = res.words.find((w) => w.originalSurface === 'بشنویم');

  assert.equal(zwnjWord?.status, 'PARTIALLY_ALIGNED');
  assert.ok(zwnjWord?.acousticRange !== null);
  assert.equal(editedWord?.status, 'UNALIGNED');
  assert.equal(editedWord?.acousticRange, null);
  assert.equal(tailWord?.status, 'PARTIALLY_ALIGNED', 'Lookahead must recover tail words after user edit');
  assert.ok(tailWord?.acousticRange !== null);
});

test('HAMTA honestly marks OOV words and incomplete CTC trellis as UNALIGNED/LOW_OR_DEGRADED without fabricating 0.5 confidence', () => {
  const engine = new HamtaAlignmentEngine();
  const vocab = new Map<string, number>([
    ['س', 1],
    ['ل', 2],
    ['ا', 3],
    ['م', 4],
  ]);
  // Only enough frames emitted for "سلام", plus an OOV word "Xyz" and another word
  const frames = [0, 1, 2, 3, 4, 0, 0, 0].map((id) => makeFrameLogProbs(5, id));
  const pcm = new Float32Array(16000);
  for (let i = 0; i < pcm.length; i++) pcm[i] = 0.2 * Math.sin((2 * Math.PI * 180 * i) / 16000);

  const res = engine.submitAlignment({
    audioId: 'oov-ctc-test',
    audioSamples: pcm,
    sampleRateHz: 16000,
    transcriptText: 'سلام xyz',
    transcriptRevisionId: 'tr_oov_1',
    transcriptLayer: 'INDEPENDENT_SCRIPT',
    ctcEvidence: {
      logProbsPerFrame: frames,
      frameStrideSec: 0.02,
      blankId: 0,
      charToVocabId: vocab,
      modelId: 'test-ctc',
      modelRevision: '1.0.0',
    },
  });

  const oovWord = res.words.find((w) => w.originalSurface === 'xyz');
  assert.ok(oovWord);
  assert.equal(oovWord.status, 'UNALIGNED');
  assert.equal(oovWord.acousticRange, null);
  assert.equal(oovWord.rawAcousticScore, null);
  assert.equal(oovWord.confidenceTier, 'UNAVAILABLE');
  assert.ok(res.confidenceSummary);
  assert.ok(res.confidenceSummary.uncertainWordCount >= 1);
  assert.equal(res.invariantCheck.passed, true);
});

test('HAMTA handles silent/empty audio with mismatchSuspected and never fabricates word timing', () => {
  const engine = new HamtaAlignmentEngine();
  const silentPcm = new Float32Array(16000 * 2);

  const res = engine.submitAlignment({
    audioId: 'silent-audio-hamta',
    audioSamples: silentPcm,
    sampleRateHz: 16000,
    transcriptText: 'سلام دنیا، این صوت خاموش است.',
    transcriptRevisionId: 'rev_silent',
    transcriptLayer: 'INDEPENDENT_SCRIPT',
  });

  assert.equal(res.mismatchSuspected, true);
  assert.equal(res.overallStatus, 'TRANSCRIPT_MISMATCH_SUSPECTED');
  assert.equal(res.confidenceSummary?.confidenceTier, 'UNAVAILABLE');
  assert.equal(res.coverage.alignedWordCount, 0);
  assert.equal(res.coverage.alignedSegmentCount, 0);
  assert.equal(res.invariantCheck.noFabricatedUniformWordSplitVerified, true);
});

test('HAMTA job lifecycle supports cancel, dispose, and deterministic cache invalidation', () => {
  const engine = new HamtaAlignmentEngine();
  const audio = buildControlledPersianPodcastAudio(16000);

  const job1 = engine.createAlignmentRequest({
    audioId: 'cancel-audio',
    audioSamples: audio.pcm,
    sampleRateHz: 16000,
    transcriptText: 'متن آزمایشی همتا',
    transcriptRevisionId: 'rev_cancel',
    transcriptLayer: 'SHAHAB_ASR' as unknown as 'VERBATIM',
  });
  const cancelled = engine.cancelAlignment(job1.requestId);
  assert.equal(cancelled.state, 'CANCELLED');
  assert.throws(() => engine.submitAlignment(job1.requestId), /ALIGNMENT_INVALID_STATE/);
  assert.throws(() => engine.getAlignmentResult(job1.requestId), /ALIGNMENT_REQUEST_CANCELLED/);

  const disposed = engine.disposeAlignmentRequest(job1.requestId);
  assert.equal(disposed.state, 'DISPOSED');
  assert.throws(() => engine.getAlignmentResult(job1.requestId), /ALIGNMENT_REQUEST_DISPOSED/);
  assert.equal(samplesToFlicks(16000, 16000), 705_600_000);
});

test('HAMTA synthetic Persian forced-alignment benchmark measures onset/offset MAE, Median, P95, and coverage honestly', () => {
  const engine = new HamtaAlignmentEngine();
  const fix = buildControlledPersianCtcFixture();

  const res = engine.submitAlignment({
    audioId: 'bench-persian-ctc',
    audioSamples: fix.pcm,
    sampleRateHz: fix.sampleRateHz,
    transcriptText: fix.transcript,
    transcriptRevisionId: 'bench_rev_1',
    transcriptLayer: 'VERBATIM',
    transcriptOrigin: 'SHAHAB_ASR',
    ctcEvidence: {
      logProbsPerFrame: fix.logProbsPerFrame,
      frameStrideSec: fix.frameStrideSec,
      blankId: fix.blankId,
      charToVocabId: fix.charToVocabId,
      modelId: 'synthetic-persian-ctc-bench',
      modelRevision: '1.0.0',
    },
  });

  const metrics = evaluateAlignmentAgainstReference(
    res,
    fix.referenceWords,
    'hamta-synthetic-persian-ctc-v1',
    'SYNTHETIC_CONTROLLED_CTC_FIXTURE',
  );

  assert.equal(metrics.evaluationSource, 'SYNTHETIC_CONTROLLED_CTC_FIXTURE');
  assert.equal(metrics.outOfOrderCount, 0);
  assert.equal(metrics.overlapCount, 0);
  assert.ok(metrics.coverageRatio > 0.75);
  assert.ok(metrics.boundaryMaeMs !== null && metrics.boundaryMaeMs < 80);
  assert.ok(metrics.boundaryMedianAbsErrorMs !== null && metrics.boundaryMedianAbsErrorMs < 80);
  assert.ok(metrics.boundaryP95AbsErrorMs !== null && metrics.boundaryP95AbsErrorMs < 120);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HamtaAlignmentEngine,
  HAMTA_ENGINE_ID,
  HAMTA_PIPELINE_ARCHITECTURE,
  preparePersianTextForAlignment,
  evaluateAlignmentAgainstReference,
  evaluateAndSelectAlignmentStrategy,
  computePauseSpansFromWords,
  detectAcousticSpeechRegions,
  samplesToFlicks,
} from './HamtaAlignmentEngine.ts';
import { runHamtaModelWordVerificationAdapter } from './HamtaAdapters.ts';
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

test('HAMTA P1 keeps cohesive numeric forms (decimals, dates, times, percent, thousands) intact and normalizes Arabic variants', () => {
  const raw = 'نسخه ۲.۰ در تاریخ ۱۴۰۵/۰۹/۱۵ ساعت ۱۲:۳۰ با مبلغ ۵۰۰٬۰۰۰ و تخفیف ٪۲۰ یا 20%؛ إعلام محكمَة';
  const prep = preparePersianTextForAlignment(raw);

  assert.equal(prep.reversibleVerified, true);
  const surfaces = prep.alignableTokens.map((t) => t.originalSurface);
  for (const expectedNumeric of ['۲.۰', '۱۴۰۵/۰۹/۱۵', '۱۲:۳۰', '۵۰۰٬۰۰۰', '٪۲۰', '20%']) {
    assert.ok(surfaces.includes(expectedNumeric), `Expected cohesive token ${expectedNumeric}`);
  }

  const arabicAlif = prep.alignableTokens.find((t) => t.originalSurface === 'إعلام');
  assert.equal(arabicAlif?.normalizedForm, 'اعلام');

  const tehMarbuta = prep.alignableTokens.find((t) => t.originalSurface === 'محكمَة');
  assert.equal(tehMarbuta?.normalizedForm, 'محکمه');
});

test('HAMTA P1 CTC expands simple integer numerals to spoken Persian words, supports non-zero blankId & raw logits, and marks partial OOV as PARTIALLY_ALIGNED', () => {
  const engine = new HamtaAlignmentEngine();
  // Custom vocab with non-zero blankId = 9
  const chars = ['د', 'و', 'س', 'ل', 'ا', 'م', 'ک', 'ت', 'ب'];
  const vocab = new Map<string, number>(chars.map((c, idx) => [c, idx]));
  const blankId = 9;
  const vocabSize = 10;

  const makePositiveLogits = (domId: number): Float32Array => {
    const row = new Float32Array(vocabSize).fill(-4.0);
    row[domId] = 6.5; // Raw unnormalized positive logits
    return row;
  };

  // Words: "سلام" + "۲" (spoken "دو") + "کتابx" (partial OOV 'x')
  const plan = [
    blankId,
    vocab.get('س')!,
    vocab.get('ل')!,
    vocab.get('ا')!,
    vocab.get('م')!,
    blankId,
    vocab.get('د')!,
    vocab.get('و')!,
    blankId,
    vocab.get('ک')!,
    vocab.get('ت')!,
    vocab.get('ا')!,
    vocab.get('ب')!,
    blankId,
  ];
  const frames = plan.map((id) => makePositiveLogits(id));
  const pcm = new Float32Array(16000);
  for (let i = 0; i < pcm.length; i++) pcm[i] = 0.25 * Math.sin((2 * Math.PI * 180 * i) / 16000);

  const res = engine.submitAlignment({
    audioId: 'ctc-numeral-blank-rawlogits',
    audioSamples: pcm,
    sampleRateHz: 16000,
    transcriptText: 'سلام ۲ کتابx ۲.۰',
    transcriptRevisionId: 'rev_num_1',
    transcriptLayer: 'INDEPENDENT_SCRIPT',
    transcriptOrigin: 'INDEPENDENT_SCRIPT',
    ctcEvidence: {
      logProbsPerFrame: frames,
      frameStrideSec: 0.02,
      blankId,
      charToVocabId: vocab,
      modelId: 'custom-ctc-blank9',
      modelRevision: '1.1',
    },
  });

  const wGreeting = res.words.find((w) => w.originalSurface === 'سلام');
  const wTwo = res.words.find((w) => w.originalSurface === '۲');
  const wPartialOov = res.words.find((w) => w.originalSurface === 'کتابx');
  const wDecimal = res.words.find((w) => w.originalSurface === '۲.۰');

  assert.equal(wGreeting?.status, 'ALIGNED');
  assert.equal(wTwo?.status, 'ALIGNED');
  assert.equal(wTwo?.originalSurface, '۲');
  assert.ok(wTwo?.acousticRange !== null && wTwo.acousticRange.endSample > wGreeting!.acousticRange!.endSample);
  assert.ok(wTwo?.rawAcousticScore !== null && wTwo.rawAcousticScore <= 1 && wTwo.rawAcousticScore > 0.5);

  assert.equal(wPartialOov?.status, 'PARTIALLY_ALIGNED', 'Partial OOV word must never be marked ALIGNED');
  assert.equal(wPartialOov?.confidenceTier, 'LOW_OR_DEGRADED');

  assert.equal(wDecimal?.status, 'AMBIGUOUS', 'Decimal literal must stay AMBIGUOUS without fabricated timing');
  assert.equal(wDecimal?.acousticRange, null);
});

test('HAMTA P1 transducer path skips malformed frameIndex and avoids distant short-word false jump', () => {
  const engine = new HamtaAlignmentEngine();
  const audio = buildControlledPersianPodcastAudio(16000);

  const emissions = [
    { tokenText: '▁امروز', frameIndex: 5, rawLogProb: -0.1 },
    { tokenText: '▁کلمه', frameIndex: 15, rawLogProb: Number.NaN },
    { tokenText: '▁تغییر', frameIndex: 25, rawLogProb: -0.1 },
    { tokenText: '▁بسیار', frameIndex: 35, rawLogProb: -0.1 },
    // Short word 'و' appears 3 positions after 'امروز', but followed by unrelated word 'پایان' (not next transcript token 'خانه')
    { tokenText: '▁و', frameIndex: 45, rawLogProb: -0.1 },
    { tokenText: '▁پایان', frameIndex: 55, rawLogProb: -0.1 },
    { tokenText: '▁خانه', frameIndex: Number.NaN, rawLogProb: -0.2 },
  ];

  const res = engine.submitAlignment({
    audioId: 'transducer-shortword-nan',
    audioSamples: audio.pcm,
    sampleRateHz: 16000,
    transcriptText: 'امروز گمشده و خانه',
    transcriptRevisionId: 'rev_tr_nan',
    transcriptLayer: 'USER_CORRECTED',
    transducerEvidence: {
      emissions,
      frameStrideSec: 0.04,
      modelId: 'test-rnnt',
      modelRevision: '1.0',
    },
  });

  const wToday = res.words.find((w) => w.originalSurface === 'امروز');
  const wShortAnd = res.words.find((w) => w.originalSurface === 'و');
  const wHouse = res.words.find((w) => w.originalSurface === 'خانه');

  assert.equal(wToday?.status, 'PARTIALLY_ALIGNED');
  assert.equal(wShortAnd?.status, 'UNALIGNED', 'Short function word must not jump >=2 slots without next-token sync');
  assert.equal(wHouse?.status, 'UNALIGNED', 'Emission with NaN frameIndex must not produce corrupt sample interval');
  assert.equal(res.invariantCheck.passed, true);
});

test('HAMTA P1 VAD multi-sentence DP groups internal pauses and handles continuous multi-sentence audio without word fabrication', () => {
  const engine = new HamtaAlignmentEngine();
  const sr = 16000;
  // 3 distinct speech bursts (with >200ms pauses) for 2 sentences
  const pcmPause = new Float32Array(sr * 3);
  const addBurst = (buf: Float32Array, sSec: number, eSec: number) => {
    for (let i = Math.floor(sSec * sr); i < Math.floor(eSec * sr); i++) {
      buf[i] = 0.3 * Math.sin((2 * Math.PI * 200 * i) / sr);
    }
  };
  addBurst(pcmPause, 0.1, 0.7);
  addBurst(pcmPause, 1.0, 1.5);
  addBurst(pcmPause, 1.9, 2.7);

  const groupedRes = engine.submitAlignment({
    audioId: 'vad-multi-pause',
    audioSamples: pcmPause,
    sampleRateHz: sr,
    transcriptText: 'سلام همتا امروز آزمایش داریم.\nاین جمله دوم است.',
    transcriptRevisionId: 'rev_vad_dp',
    transcriptLayer: 'INDEPENDENT_SCRIPT',
  });

  assert.equal(groupedRes.segments.length, 2);
  assert.ok(groupedRes.segments[0].acousticRange !== null);
  assert.ok(groupedRes.segments[1].acousticRange !== null);
  assert.ok(groupedRes.segments[0].acousticRange!.endSample <= groupedRes.segments[1].acousticRange!.startSample);
  assert.equal(groupedRes.invariantCheck.noFabricatedUniformWordSplitVerified, true);

  // 1 continuous speech burst with 2 sentences
  const pcmCont = new Float32Array(sr * 2);
  addBurst(pcmCont, 0.1, 1.8);
  const contRes = engine.submitAlignment({
    audioId: 'vad-continuous-2sent',
    audioSamples: pcmCont,
    sampleRateHz: sr,
    transcriptText: 'اولین جمله است.\nدومین جمله هم اینجاست.',
    transcriptRevisionId: 'rev_vad_cont',
    transcriptLayer: 'INDEPENDENT_SCRIPT',
  });
  assert.equal(contRes.segments.length, 2);
  assert.ok(contRes.segments[0].acousticRange !== null);
  assert.ok(contRes.segments[1].acousticRange !== null);
  assert.ok(contRes.segments[0].acousticRange!.endSample <= contRes.segments[1].acousticRange!.startSample);
  assert.equal(contRes.invariantCheck.noFabricatedUniformWordSplitVerified, true);
});

test('HAMTA P2 cache keys distinguish evidence/sampleRate, LRU & job bounds prune cleanly, dispose frees RUNNING safely, and abortSignal cancels coherently', () => {
  const engine = new HamtaAlignmentEngine({ maxCacheEntries: 2, maxJobRecords: 3 });
  const pcm = new Float32Array(16000);
  for (let i = 0; i < pcm.length; i++) pcm[i] = 0.2 * Math.sin((2 * Math.PI * 220 * i) / 16000);

  const baseVocab = new Map<string, number>([['س', 1], ['ل', 2], ['ا', 3], ['م', 4]]);
  const framesA = [0, 1, 2, 3, 4, 0].map((id) => makeFrameLogProbs(5, id));
  const framesB = [0, 0, 1, 2, 3, 4].map((id) => makeFrameLogProbs(5, id));

  const resA = engine.submitAlignment({
    audioId: 'cache-diff',
    audioSamples: pcm,
    sampleRateHz: 16000,
    originalSampleRateHz: 16000,
    transcriptText: 'سلام',
    transcriptRevisionId: 'rev1',
    transcriptLayer: 'VERBATIM',
    ctcEvidence: {
      logProbsPerFrame: framesA,
      frameStrideSec: 0.02,
      blankId: 0,
      charToVocabId: baseVocab,
      modelId: 'm1',
      modelRevision: '1.0',
    },
  });
  const resB = engine.submitAlignment({
    audioId: 'cache-diff',
    audioSamples: pcm,
    sampleRateHz: 16000,
    originalSampleRateHz: 16000,
    transcriptText: 'سلام',
    transcriptRevisionId: 'rev1',
    transcriptLayer: 'VERBATIM',
    ctcEvidence: {
      logProbsPerFrame: framesB,
      frameStrideSec: 0.02,
      blankId: 0,
      charToVocabId: baseVocab,
      modelId: 'm1',
      modelRevision: '1.0',
    },
  });
  const resC = engine.submitAlignment({
    audioId: 'cache-diff',
    audioSamples: pcm,
    sampleRateHz: 16000,
    originalSampleRateHz: 48000,
    transcriptText: 'سلام',
    transcriptRevisionId: 'rev1',
    transcriptLayer: 'VERBATIM',
    ctcEvidence: {
      logProbsPerFrame: framesB,
      frameStrideSec: 0.02,
      blankId: 0,
      charToVocabId: baseVocab,
      modelId: 'm1',
      modelRevision: '1.0',
    },
  });

  assert.notEqual(resA.cacheKey, resB.cacheKey);
  assert.notEqual(resB.cacheKey, resC.cacheKey);
  assert.equal(resB.cacheHit, false);
  assert.equal(engine.getCacheSize(), 2, 'LRU cache must stay bounded at maxCacheEntries=2');

  // Job table bound check
  engine.submitAlignment({
    audioId: 'job-bound-4',
    audioSamples: pcm,
    sampleRateHz: 16000,
    transcriptText: 'متن چهارم',
    transcriptRevisionId: 'rev4',
    transcriptLayer: 'INDEPENDENT_SCRIPT',
  });
  assert.ok(engine.getJobCount() <= 3, 'Terminal jobs must prune to stay bounded');

  // AbortSignal cooperative cancellation
  const ac = new AbortController();
  ac.abort();
  assert.throws(
    () =>
      engine.submitAlignment({
        requestId: 'abort-req-1',
        audioId: 'abort-aud',
        audioSamples: pcm,
        sampleRateHz: 16000,
        transcriptText: 'لغو عملیات',
        transcriptRevisionId: 'rev_abort',
        transcriptLayer: 'INDEPENDENT_SCRIPT',
        abortSignal: ac.signal,
      }),
    /ALIGNMENT_CANCELLED_DURING_EXECUTION/,
  );
  assert.equal(engine.getAlignmentStatus('abort-req-1').state, 'CANCELLED');

  // Dispose releases result cleanly
  const disposed = engine.disposeAlignmentRequest('abort-req-1');
  assert.equal(disposed.state, 'DISPOSED');
  assert.throws(() => engine.getAlignmentResult('abort-req-1'), /ALIGNMENT_REQUEST_DISPOSED/);
});

test('HAMTA Intelligence Strategy Layer downgrades corrupted (>50% NaN) and duration-mismatched (>3.5x) CTC cleanly to VAD fallback', () => {
  const sr = 16000;
  const pcm = new Float32Array(sr * 2);
  for (let i = 3200; i < 25600; i++) {
    pcm[i] = 0.25 * Math.sin((2 * Math.PI * 220 * i) / sr);
  }
  const prep = preparePersianTextForAlignment('سلام دنیا');
  const regions = detectAcousticSpeechRegions(pcm, sr);
  const vocab = new Map<string, number>([['س', 1], ['ل', 2], ['ا', 3], ['م', 4]]);

  // Case 1: >50% NaN frames -> must downgrade cleanly to ACOUSTIC_VAD_ANCHORED_SEGMENT
  const badNanFrames = Array.from({ length: 10 }, (_, idx) => {
    const row = new Float32Array(5).fill(idx < 7 ? Number.NaN : -1.0);
    return row;
  });
  const nanDecision = evaluateAndSelectAlignmentStrategy({
    totalAudioSamples: pcm.length,
    sampleRateHz: sr,
    audioDurationSec: 2.0,
    preparedText: prep,
    speechRegions: regions,
    ctcEvidence: {
      logProbsPerFrame: badNanFrames,
      frameStrideSec: 0.02,
      blankId: 0,
      charToVocabId: vocab,
      modelId: 'corrupt-ctc',
      modelRevision: '1.0',
    },
  });
  assert.equal(nanDecision.selectedBackend, 'ACOUSTIC_VAD_ANCHORED_SEGMENT');
  assert.equal(nanDecision.downgradedFrom, 'CTC_VITERBI_LOGPROBS');
  assert.equal(nanDecision.evidenceQuality.ctcUsable, false);

  // Case 2: CTC duration > 3.5x audio duration (10s CTC on 2s audio) -> reject mismatch & downgrade
  const overlongFrames = Array.from({ length: 500 }, () => makeFrameLogProbs(5, 0));
  const overlongDecision = evaluateAndSelectAlignmentStrategy({
    totalAudioSamples: pcm.length,
    sampleRateHz: sr,
    audioDurationSec: 2.0,
    preparedText: prep,
    speechRegions: regions,
    ctcEvidence: {
      logProbsPerFrame: overlongFrames,
      frameStrideSec: 0.02, // 10s vs 2s audio = 5x
      blankId: 0,
      charToVocabId: vocab,
      modelId: 'mismatched-ctc',
      modelRevision: '1.0',
    },
  });
  assert.equal(overlongDecision.selectedBackend, 'ACOUSTIC_VAD_ANCHORED_SEGMENT');
  assert.equal(overlongDecision.downgradedFrom, 'CTC_VITERBI_LOGPROBS');
});

test('HAMTA computes BRIEF_PAUSE, PAUSE, and SILENCE spans and handles thousand-separated integers & numericSubtype', () => {
  const prep = preparePersianTextForAlignment('مبلغ ۵۰۰٬۰۰۰ در تاریخ ۱۴۰۵/۰۹/۱۵ ساعت ۱۲:۳۰ نسخه ۲.۰ با ۲۰٪ تخفیف');
  const findTok = (s: string) => prep.alignableTokens.find((t) => t.originalSurface === s);
  assert.equal(findTok('۵۰۰٬۰۰۰')?.numericSubtype, 'THOUSAND_SEPARATED');
  assert.equal(findTok('۱۴۰۵/۰۹/۱۵')?.numericSubtype, 'DATE');
  assert.equal(findTok('۱۲:۳۰')?.numericSubtype, 'TIME');
  assert.equal(findTok('۲.۰')?.numericSubtype, 'DECIMAL');
  assert.equal(findTok('۲۰٪')?.numericSubtype, 'PERCENTAGE');

  const sr = 16000;
  const dummyWords = [
    { start: 0.1, end: 0.4, surface: 'یک' },
    { start: 0.58, end: 0.8, surface: 'دو' }, // 180ms -> BRIEF_PAUSE
    { start: 1.25, end: 1.5, surface: 'سه' }, // 450ms -> PAUSE
    { start: 2.4, end: 2.7, surface: 'چهار' }, // 900ms -> SILENCE
  ].map((w, idx) => ({
    wordId: `w_${idx + 1}`,
    tokenIndex: idx,
    originalSurface: w.surface,
    normalizedForm: w.surface,
    originalCharStart: idx * 3,
    originalCharEnd: idx * 3 + w.surface.length,
    tokenKind: 'PERSIAN_WORD' as const,
    status: 'ALIGNED' as const,
    granularity: 'WORD_LEVEL' as const,
    acousticRange: {
      startSample: Math.round(w.start * sr),
      endSample: Math.round(w.end * sr),
      sampleRateHz: sr,
      startSec: w.start,
      endSec: w.end,
      durationMs: Math.round((w.end - w.start) * 1000),
      startFlicks: samplesToFlicks(Math.round(w.start * sr), sr),
      endFlicks: samplesToFlicks(Math.round(w.end * sr), sr),
    },
    sourceRange: null,
    trailingPunctuation: [],
    rawAcousticScore: 0.9,
    rawScoreCalibrationState: 'UNCALIBRATED_RAW_MODEL_SCORE' as const,
    notes: '',
  }));

  const pauses = computePauseSpansFromWords(dummyWords, sr);
  assert.equal(pauses.length, 3);
  assert.equal(pauses[0].kind, 'BRIEF_PAUSE');
  assert.equal(pauses[1].kind, 'PAUSE');
  assert.equal(pauses[2].kind, 'SILENCE');
});

test('HAMTA bridges modelWordEvidence via runHamtaModelWordVerificationAdapter and emits pauses on result', () => {
  const sr = 16000;
  const pcm = new Float32Array(sr * 3);
  for (let i = 1600; i < 44000; i++) {
    pcm[i] = 0.25 * Math.sin((2 * Math.PI * 200 * i) / sr);
  }
  const res = runHamtaModelWordVerificationAdapter({
    audioId: 'model-words-1',
    audioSamples: pcm,
    sampleRateHz: sr,
    transcriptText: 'سلام همتا امروز',
    transcriptRevisionId: 'rev_mw_1',
    transcriptLayer: 'VERBATIM',
    transcriptOrigin: 'SHAHAB_ASR',
    modelWordEvidence: {
      modelId: 'external-word-aligner',
      modelRevision: '1.0',
      timingKind: 'MODEL_WORD_TIMESTAMPS',
      words: [
        { wordText: 'سلام', startSec: 0.2, endSec: 0.5, confidence: 0.92 },
        { wordText: 'همتا', startSec: 0.9, endSec: 1.4, confidence: 0.89 },
        { wordText: 'امروز', startSec: 1.45, endSec: 2.0, confidence: 0.94 },
      ],
    },
  });

  assert.equal(res.backendMode, 'TRANSDUCER_TOKEN_EMISSION_LATTICE');
  assert.equal(res.strategyDecision?.selectedBackend, 'TRANSDUCER_TOKEN_EMISSION_LATTICE');
  assert.ok(res.pauses && res.pauses.length >= 1, 'Expected detected pause between سلام and همتا (400ms gap)');
  assert.equal(res.pauses![0].kind, 'PAUSE');
  assert.equal(res.invariantCheck.passed, true);
});



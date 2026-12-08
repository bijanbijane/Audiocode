import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectAcousticSpeechRegions,
  evaluateAlignmentAgainstReference,
  FLICKS_PER_SECOND,
  HamtaAlignmentEngine,
  preparePersianTextForAlignment,
  samplesToFlicks,
} from './HamtaAlignmentEngine.ts';
import { adaptHamtaResultToAudioTimingContract } from './HamtaAdapters.ts';

function synthToneBursts(sampleRateHz: number, burstsSec: [number, number][], totalSec: number): Float32Array {
  const pcm = new Float32Array(Math.round(totalSec * sampleRateHz));
  for (const [sSec, eSec] of burstsSec) {
    const s = Math.max(0, Math.round(sSec * sampleRateHz));
    const e = Math.min(pcm.length, Math.round(eSec * sampleRateHz));
    for (let i = s; i < e; i++) {
      const t = i / sampleRateHz;
      pcm[i] = 0.25 * Math.sin(2 * Math.PI * 210 * t) + 0.1 * Math.sin(2 * Math.PI * 520 * t);
    }
  }
  return pcm;
}

test('HamtaAlignmentEngine: exact flick math, reversible Persian prep & ZWNJ preservation', () => {
  assert.equal(samplesToFlicks(48_000, 48_000), FLICKS_PER_SECOND);
  assert.equal(samplesToFlicks(16_000, 16_000), 705_600_000);

  const raw = 'سلام، می‌خواهیم نسخه ۲.۰ موتور HAMTA را بررسی كنيم!';
  const prep = preparePersianTextForAlignment(raw);
  assert.equal(prep.reversibleVerified, true);
  assert.equal(prep.zwnjCompoundCount, 1);
  assert.ok(prep.numericRiskCount >= 1);
  const kTok = prep.alignableTokens.find((t) => t.originalSurface === 'كنيم');
  assert.ok(kTok);
  assert.equal(kTok.normalizedForm, 'کنیم');
});

test('HamtaAlignmentEngine: detects acoustic speech regions via 20ms RMS & flatness', () => {
  const sr = 16_000;
  const pcm = synthToneBursts(sr, [[0.3, 1.1], [1.6, 2.5]], 3.0);
  const regions = detectAcousticSpeechRegions(pcm, sr);
  assert.equal(regions.length, 2);
  assert.ok(regions[0].startSec >= 0.2 && regions[0].endSec <= 1.25);
  assert.ok(regions[1].startSec >= 1.5 && regions[1].endSec <= 2.65);

  const silence = new Float32Array(sr * 2);
  assert.equal(detectAcousticSpeechRegions(silence, sr).length, 0);
});

test('HamtaAlignmentEngine: transducer emission lattice aligns TOKEN_LEVEL honestly & adapts to AudioTiming', () => {
  const sr = 16_000;
  const pcm = synthToneBursts(sr, [[0.1, 1.4]], 1.6);
  const engine = new HamtaAlignmentEngine();

  const res = engine.submitAlignment({
    audioId: 'rnnt-lattice-test',
    audioSamples: pcm,
    sampleRateHz: sr,
    transcriptText: 'سلام دنیا',
    transcriptRevisionId: 'rev_rnnt_1',
    transcriptLayer: 'VERBATIM',
    transducerEvidence: {
      frameStrideSec: 0.04,
      modelId: 'persian-zipformer-test',
      modelRevision: '1.0',
      tokens: [
        { token: '▁سلام', emissionFrame: 5, confidence: 0.91 },
        { token: '▁دنیا', emissionFrame: 18, confidence: 0.88 },
      ],
    },
  });

  assert.equal(res.backendMode, 'TRANSDUCER_TOKEN_EMISSION_LATTICE');
  assert.equal(res.effectiveGranularity, 'TOKEN_LEVEL');
  assert.equal(res.coverage.alignedWordCount, 2);
  assert.equal(res.invariantCheck.passed, true);

  const adapted = adaptHamtaResultToAudioTimingContract(res);
  assert.equal(adapted.alignedCount, 2);
  assert.equal(adapted.tokens[0].alignmentState, 'ALIGNED');
  assert.equal(adapted.tokens[0].alignmentMethod, 'ASR_TOKEN_TIMESTAMP');

  const refMetrics = evaluateAlignmentAgainstReference(
    res,
    [
      { word: 'سلام', startSec: 0.2, endSec: 0.24 },
      { word: 'دنیا', startSec: 0.72, endSec: 0.76 },
    ],
    'rnnt-test',
    'SYNTHETIC_CONTROLLED_CTC_FIXTURE',
  );
  assert.equal(refMetrics.alignedWordCount, 2);
  assert.equal(refMetrics.overlapCount, 0);
});

test('HamtaAlignmentEngine: request lifecycle (create -> cancel -> dispose)', () => {
  const engine = new HamtaAlignmentEngine();
  const pcm = synthToneBursts(16_000, [[0.2, 0.8]], 1.0);
  const rec = engine.createAlignmentRequest({
    audioId: 'lifecycle-1',
    audioSamples: pcm,
    sampleRateHz: 16_000,
    transcriptText: 'سلام',
    transcriptRevisionId: 'r1',
    transcriptLayer: 'INDEPENDENT_SCRIPT',
  });
  assert.equal(engine.getAlignmentStatus(rec.requestId).status, 'PENDING');
  assert.equal(engine.cancelAlignment(rec.requestId), true);
  assert.equal(engine.getAlignmentStatus(rec.requestId).status, 'CANCELLED');
  assert.throws(() => engine.submitAlignment(rec.requestId), /HAMTA_ALIGNMENT_REQUEST_CANCELLED/);
  assert.equal(engine.disposeAlignmentRequest(rec.requestId), true);
  assert.equal(engine.getAlignmentStatus(rec.requestId).status, 'NOT_FOUND');
});

test('Regression: Persian decimals/dates, ZWSP/Swash-Kaf/Heh-Goal normalization, and soft-onset VAD capture', () => {
  // 1. Decimal '۲.۰' and Persian date '۱۴۰۴/۰۱/۲۵' must NOT split on '.' or '/'
  const prep = preparePersianTextForAlignment('نسخه ۲.۰ در تاریخ ۱۴۰۴/۰۱/۲۵ با کتاب\u200Bهای\u200Cتان و ڪتاب\u06C1');
  const numTokens = prep.alignableTokens.filter((t) => t.tokenKind === 'NUMERIC_LITERAL');
  assert.deepEqual(
    numTokens.map((t) => t.originalSurface),
    ['۲.۰', '۱۴۰۴/۰۱/۲۵'],
  );
  assert.equal(prep.reversibleVerified, true);
  assert.equal(numTokens[0].normalizedDigitsForm, '2.0');
  assert.equal(numTokens[1].normalizedDigitsForm, '1404/01/25');

  const swashTok = prep.alignableTokens.find((t) => t.originalSurface.includes('ڪ'));
  assert.ok(swashTok);
  assert.equal(swashTok.normalizedForm, 'کتابه');

  // 2. Gentle fricative/aspiration frame preceding vowel core must be captured (not dropped as late onset)
  const sr = 16_000;
  const frameLen = 320; // 20ms
  const pcm = new Float32Array(sr * 1.2);
  // Vowel core frames [15..35) = [0.30s..0.70s] at RMS ~0.25, preceded by soft fricative at frame 14 [0.28s..0.30s] RMS ~0.045
  for (let i = 14 * frameLen; i < 15 * frameLen; i++) {
    pcm[i] = 0.065 * Math.sin((2 * Math.PI * 1200 * i) / sr);
  }
  for (let i = 15 * frameLen; i < 35 * frameLen; i++) {
    pcm[i] = 0.35 * Math.sin((2 * Math.PI * 220 * i) / sr);
  }
  const regions = detectAcousticSpeechRegions(pcm, sr);
  assert.equal(regions.length, 1);
  assert.ok(regions[0].startSec <= 0.281, `Expected soft onset capture <= 0.281s, got ${regions[0].startSec}`);
});


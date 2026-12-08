import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareHamtaStrategies,
  evaluateHamtaComprehensive,
  extractWordsFromTextGrid,
  inspectGoldCorpusStatus,
  parsePraatTextGrid,
  validateGoldWordAnnotations,
} from './HamtaEvaluationHarness.ts';
import { HamtaAlignmentEngine } from './HamtaAlignmentEngine.ts';
import { buildControlledPersianCtcFixture } from '../shahab/ShahabSpeechPrepArtifacts.ts';

test('HamtaEvaluationHarness: parses Persian UTF-8 Praat TextGrid & validates gold intervals strictly', () => {
  const tgRaw = `File type = "ooTextFile"
Object class = "TextGrid"

xmin = 0
xmax = 2.000000
tiers? <exists>
size = 1
item []:
    item [1]:
        class = "IntervalTier"
        name = "words"
        xmin = 0
        xmax = 2.000000
        intervals: size = 4
        intervals [1]:
            xmin = 0.000000
            xmax = 0.250000
            text = ""
        intervals [2]:
            xmin = 0.250000
            xmax = 0.800000
            text = "سلام"
        intervals [3]:
            xmin = 0.800000
            xmax = 1.450000
            text = "می‌خواهیم"
        intervals [4]:
            xmin = 1.450000
            xmax = 2.000000
            text = "<sil>"
`;
  const doc = parsePraatTextGrid(tgRaw);
  const words = extractWordsFromTextGrid(doc);
  assert.equal(words.length, 2);
  assert.equal(words[1].word, 'می‌خواهیم');

  const valid = validateGoldWordAnnotations(words, doc.xmax);
  assert.equal(valid.valid, true);

  // Reject overlaps & draft sentinels
  const invalid = validateGoldWordAnnotations(
    [
      { word: 'سلام', startSec: 0.5, endSec: 1.0 },
      { word: '__DRAFT__', startSec: 0.8, endSec: 1.2 },
    ],
    2.0,
  );
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.some((e) => e.includes('GOLD_DRAFT_SENTINEL')));
  assert.ok(invalid.errors.some((e) => e.includes('GOLD_OVERLAPPING_WORDS')));
});

test('HamtaEvaluationHarness: evaluates tolerance F1, IoU, strategy comparison & honest gold status', () => {
  const fix = buildControlledPersianCtcFixture();
  const engine = new HamtaAlignmentEngine();

  const comparison = compareHamtaStrategies({
    engine,
    datasetLabel: 'controlled-ctc-bench',
    evaluationSource: 'SYNTHETIC_CONTROLLED_CTC_FIXTURE',
    referenceWords: fix.referenceWords,
    strategies: [
      {
        strategyId: 'ctc-viterbi',
        request: {
          audioId: 'eval-ctc',
          audioSamples: fix.pcm,
          sampleRateHz: fix.sampleRateHz,
          transcriptText: fix.transcript,
          transcriptRevisionId: 'r_ctc',
          transcriptLayer: 'VERBATIM',
          ctcEvidence: {
            logProbsPerFrame: fix.logProbsPerFrame,
            frameStrideSec: fix.frameStrideSec,
            blankId: fix.blankId,
            charToVocabId: fix.charToVocabId,
            modelId: 'eval-ctc',
            modelRevision: '1.0',
          },
        },
      },
      {
        strategyId: 'vad-segment-only',
        request: {
          audioId: 'eval-vad',
          audioSamples: fix.pcm,
          sampleRateHz: fix.sampleRateHz,
          transcriptText: fix.transcript,
          transcriptRevisionId: 'r_vad',
          transcriptLayer: 'VERBATIM',
        },
      },
    ],
  });

  assert.equal(comparison.length, 2);
  const ctcReport = comparison[0].report;
  assert.equal(ctcReport.goldVerified, false);
  assert.equal(ctcReport.metrics.boundaryMaeMs, 0);
  assert.equal(ctcReport.meanWordIou, 1);
  assert.equal(ctcReport.toleranceBreakdown[0].f1, 1);

  const vadReport = comparison[1].report;
  assert.equal(vadReport.metrics.alignedWordCount, 0);
  assert.ok(vadReport.failureCategories.includes('SEGMENT_ONLY_NO_CTC'));

  const goldStatus = inspectGoldCorpusStatus(0);
  assert.equal(goldStatus.status, 'NOT_MEASURED_NO_GOLD_CORPUS_ON_DISK');

  // Verify standalone evaluateHamtaComprehensive rejects empty overlap issues
  const direct = evaluateHamtaComprehensive({
    result: engine.submitAlignment({
      audioId: 'eval-ctc-2',
      audioSamples: fix.pcm,
      sampleRateHz: fix.sampleRateHz,
      transcriptText: fix.transcript,
      transcriptRevisionId: 'r_ctc',
      transcriptLayer: 'VERBATIM',
      ctcEvidence: {
        logProbsPerFrame: fix.logProbsPerFrame,
        frameStrideSec: fix.frameStrideSec,
        blankId: fix.blankId,
        charToVocabId: fix.charToVocabId,
        modelId: 'eval-ctc',
        modelRevision: '1.0',
      },
    }),
    referenceWords: fix.referenceWords,
    datasetLabel: 'direct-check',
    evaluationSource: 'SYNTHETIC_CONTROLLED_CTC_FIXTURE',
  });
  assert.equal(direct.metrics.overlapCount, 0);
  assert.equal(direct.metrics.outOfOrderCount, 0);
});

test('HamtaEvaluationHarness: separates omitted, inserted, mismatched, ambiguous words and computes segmentAnchorEval for SEGMENT_LEVEL', () => {
  const fix = buildControlledPersianCtcFixture();
  const engine = new HamtaAlignmentEngine();

  // 1. Real VAD segment-only run -> tests segmentAnchorEval + strict null boundaryMaeMs
  const vadRes = engine.submitAlignment({
    audioId: 'eval-seg-anchor',
    audioSamples: fix.pcm,
    sampleRateHz: fix.sampleRateHz,
    transcriptText: fix.transcript,
    transcriptRevisionId: 'rev_seg_anchor',
    transcriptLayer: 'VERBATIM',
  });
  const refWithAmbiguity = fix.referenceWords.map((w, idx) =>
    idx === 0 ? { ...w, ambiguous: true, ambiguityNote: 'مرز مبهم' } : w,
  );
  const vadEval = evaluateHamtaComprehensive({
    result: vadRes,
    datasetLabel: 'seg-anchor-test',
    evaluationSource: 'HUMAN_ANNOTATED_GOLD_CORPUS',
    referenceWords: refWithAmbiguity,
  });
  assert.equal(vadEval.metrics.boundaryMaeMs, null);
  assert.ok(vadEval.segmentAnchorEval);
  assert.ok(vadEval.segmentAnchorEval.vadSegmentCount >= 1);
  assert.ok(vadEval.segmentAnchorEval.referenceSpanSec !== null);
  assert.ok(vadEval.ambiguousWords.some((a) => a.origin === 'HUMAN_GOLD_FLAGGED'));
  assert.equal(vadEval.omittedWords.length, fix.referenceWords.length);

  // 2. Real CTC run where Gold has an extra omitted word and transcript adds an inserted/substituted word + numeric token
  const ctcResult = engine.submitAlignment({
    audioId: 'eval-ctc-mismatch',
    audioSamples: fix.pcm,
    sampleRateHz: fix.sampleRateHz,
    transcriptText: `${fix.transcript} اضافی ۲۰۲۵`,
    transcriptRevisionId: 'rev_ctc_mismatch',
    transcriptLayer: 'VERBATIM',
    ctcEvidence: {
      logProbsPerFrame: fix.logProbsPerFrame,
      frameStrideSec: fix.frameStrideSec,
      blankId: fix.blankId,
      charToVocabId: fix.charToVocabId,
      modelId: 'eval-ctc',
      modelRevision: '1.0',
    },
  });
  const mismatchReport = evaluateHamtaComprehensive({
    result: ctcResult,
    datasetLabel: 'ctc-mismatch-test',
    evaluationSource: 'HUMAN_ANNOTATED_GOLD_CORPUS',
    referenceWords: [
      ...fix.referenceWords.map((w, idx) =>
        idx === 0 ? { ...w, ambiguous: true, ambiguityNote: 'گفتار هم‌پوشان' } : w,
      ),
      { word: 'جامانده', startSec: 1.5, endSec: 1.7 },
    ],
  });

  assert.ok(mismatchReport.omittedWords.includes('جامانده'));
  assert.ok(mismatchReport.insertedWords.includes('اضافی'));
  assert.ok(
    mismatchReport.mismatchedWords.some(
      (m) => m.expectedWord === 'جامانده' && m.actualWord === 'اضافی' && m.reason === 'SUBSTITUTED_WORD',
    ),
  );
  assert.ok(mismatchReport.ambiguousWords.some((a) => a.origin === 'HUMAN_GOLD_FLAGGED'));
  assert.ok(mismatchReport.ambiguousWords.some((a) => a.origin === 'ENGINE_NUMERIC_UNEXPANDED'));
});


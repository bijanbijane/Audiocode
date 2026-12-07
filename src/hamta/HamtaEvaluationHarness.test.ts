import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateCorpusFaBench,
  evaluateUtteranceFaBench,
  extractEvalIntervalsFromHamtaResult,
  normalizePersianWordLabelForEval,
  parsePraatTextGrid,
} from './HamtaEvaluationHarness.ts';
import { HamtaAlignmentEngine } from './HamtaAlignmentEngine.ts';

const SAMPLE_GOLD_TEXTGRID = `File type = "ooTextFile"
Object class = "TextGrid"

xmin = 0
xmax = 2.0
tiers? <exists>
size = 6
item []:
    item [1]:
        class = "IntervalTier"
        name = "speaker"
        xmin = 0
        xmax = 2.0
        intervals: size = 1
        intervals [1]:
            xmin = 0
            xmax = 2.0
            text = "spk_01"
    item [2]:
        class = "IntervalTier"
        name = "words"
        xmin = 0
        xmax = 2.0
        intervals: size = 4
        intervals [1]:
            xmin = 0
            xmax = 0.2
            text = ""
        intervals [2]:
            xmin = 0.2
            xmax = 0.7
            text = "سلام"
        intervals [3]:
            xmin = 0.7
            xmax = 1.4
            text = "دنیا"
        intervals [4]:
            xmin = 1.4
            xmax = 2.0
            text = ""
    item [3]:
        class = "IntervalTier"
        name = "language"
        xmin = 0
        xmax = 2.0
        intervals: size = 1
        intervals [1]:
            xmin = 0
            xmax = 2.0
            text = "fa"
    item [4]:
        class = "IntervalTier"
        name = "disfluency_events"
        xmin = 0
        xmax = 2.0
        intervals: size = 1
        intervals [1]:
            xmin = 0
            xmax = 2.0
            text = ""
    item [5]:
        class = "IntervalTier"
        name = "repetition_events"
        xmin = 0
        xmax = 2.0
        intervals: size = 1
        intervals [1]:
            xmin = 0
            xmax = 2.0
            text = ""
    item [6]:
        class = "IntervalTier"
        name = "annotation_uncertainty"
        xmin = 0
        xmax = 2.0
        intervals: size = 1
        intervals [1]:
            xmin = 0
            xmax = 2.0
            text = ""
`;

describe('hamta/HamtaEvaluationHarness', () => {
  it('parses 6-tier Praat TextGrid, preserves words, and flags UNVERIFIED_MACHINE_DRAFT', () => {
    const parsed = parsePraatTextGrid(SAMPLE_GOLD_TEXTGRID, 2.0);
    assert.equal(parsed.schemaErrors.length, 0);
    assert.equal(parsed.isUnverifiedMachineDraft, false);
    assert.equal(parsed.wordIntervals.length, 2);
    assert.deepEqual(
      parsed.wordIntervals.map((w) => w.word),
      ['سلام', 'دنیا'],
    );

    const draftTextGrid = SAMPLE_GOLD_TEXTGRID.replace(
      'text = ""\n',
      'text = ""\n',
    ).replace(
      /name = "annotation_uncertainty"[\s\S]*?text = ""/,
      (m) => m.replace('text = ""', 'text = "UNVERIFIED_MACHINE_DRAFT"'),
    );
    const parsedDraft = parsePraatTextGrid(draftTextGrid, 2.0);
    assert.equal(parsedDraft.isUnverifiedMachineDraft, true);
  });

  it('normalizes Persian/Arabic orthography consistently with FA-Bench without merging words', () => {
    assert.equal(normalizePersianWordLabelForEval('كِتاب‌هایَش'), 'کتابهایش');
    assert.equal(normalizePersianWordLabelForEval('مدرسة'), 'مدرسه');
  });

  it('computes exact onset/offset MAE and tolerance F1 and preserves repeated words', () => {
    const ref = [
      { word: 'سلام', startSec: 0.2, endSec: 0.6 },
      { word: 'سلام', startSec: 0.7, endSec: 1.1 },
    ];
    const hyp = [
      { word: 'سلام', startSec: 0.21, endSec: 0.62 }, // +10ms onset, +20ms offset
      { word: 'سلام', startSec: 0.73, endSec: 1.14 }, // +30ms onset, +40ms offset
    ];

    const report = evaluateUtteranceFaBench({
      clipId: 'clip-1',
      refWords: ref,
      hypWords: hyp,
      audioDurationSec: 2.0,
      track: 'TRACK_A_REFERENCE',
      provenance: 'SYNTHETIC_CONTROLLED_FIXTURE',
    });

    assert.equal(report.matchedWordCount, 2);
    assert.equal(report.onsetMaeMs, 20);
    assert.equal(report.offsetMaeMs, 30);
    assert.equal(report.boundaryMaeMs, 25);
    const tol50 = report.toleranceMetrics.find((t) => t.toleranceMs === 50);
    assert.equal(tol50?.f1, 1);
  });

  it('keeps HUMAN_VERIFIED_GOLD status NOT_MEASURED when gold clips lack verified annotators or are machine drafts', () => {
    const emptySummary = evaluateCorpusFaBench({
      clips: [],
      track: 'TRACK_A_REFERENCE',
      provenance: 'HUMAN_VERIFIED_GOLD',
    });
    assert.equal(emptySummary.goldBenchmarkStatus, 'NOT_MEASURED');
    assert.equal(emptySummary.gateCheck50msMedianAnd150msP95, false);

    const draftRejected = evaluateCorpusFaBench({
      clips: [
        {
          clipId: 'draft-1',
          refWords: [{ word: 'سلام', startSec: 0.1, endSec: 0.5 }],
          hypWords: [{ word: 'سلام', startSec: 0.1, endSec: 0.5 }],
          audioDurationSec: 1.0,
          isUnverifiedMachineDraft: true,
        },
      ],
      track: 'TRACK_A_REFERENCE',
      provenance: 'HUMAN_VERIFIED_GOLD',
    });
    assert.equal(draftRejected.goldBenchmarkStatus, 'NOT_MEASURED');
  });

  it('extracts evaluation intervals directly from HamtaAlignmentEngine CTC result', () => {
    const engine = new HamtaAlignmentEngine();
    const charList = ['<blk>', 'س', 'ل', 'ا', 'م'];
    const vocab = new Map(charList.map((c, i) => [c, i]));
    const frames: Float32Array[] = [];
    for (let i = 0; i < 4; i++) {
      const f = new Float32Array(5).fill(-8);
      f[0] = -0.05;
      frames.push(f);
    }
    for (const ch of 'سلام'.split('')) {
      for (let r = 0; r < 3; r++) {
        const f = new Float32Array(5).fill(-8);
        f[vocab.get(ch)!] = -0.05;
        frames.push(f);
      }
    }

    const pcm = new Float32Array(16000).fill(0.15);
    const res = engine.submitAlignment({
      audioId: 'eval-extract-1',
      audioSamples: pcm,
      sampleRateHz: 16000,
      transcriptText: 'سلام',
      transcriptRevisionId: 'rev-1',
      transcriptLayer: 'VERBATIM',
      transcriptOrigin: 'INDEPENDENT_SCRIPT',
      ctcEvidence: {
        frameStrideSec: 0.02,
        blankId: 0,
        charToVocabId: vocab,
        logProbsPerFrame: frames,
        modelId: 'eval-ctc',
        modelRevision: '1.0',
      },
    });

    const extracted = extractEvalIntervalsFromHamtaResult(res);
    assert.equal(extracted.timedWords.length, 1);
    assert.equal(extracted.unalignedCount, 0);
  });
});

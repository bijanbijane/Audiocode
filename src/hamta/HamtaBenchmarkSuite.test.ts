import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildDefaultBenchmarkCalibrationFixtures,
  HamtaBenchmarkSuite,
} from './HamtaBenchmarkSuite.ts';
import {
  HamtaAlignmentEngine,
  preparePersianTextForAlignment,
} from './HamtaAlignmentEngine.ts';
import {
  auditHumanAnnotationAgainstTranscript,
} from './HamtaEvaluationHarness.ts';
import { InMemoryBenchmarkPersistence } from './HamtaBenchmarkPersistence.ts';
import {
  decodeAudioBufferToMonoPcm,
  HamtaOnnxCtcEvidenceProvider,
  resampleTo16kMono,
} from './HamtaCtcEvidenceProvider.ts';
import {
  applyTokenInsertAfterEdit,
  applyTokenMergeEdit,
  applyTokenReorderEdit,
  applyTokenSplitEdit,
  reconcileUserEditedTokensPreservingAcousticTiming,
} from './HamtaStudioAdapter.ts';
import { exportTranscript } from '../utils/subtitleExporter.ts';
import { exportTranscriptToNistCtm } from '../engine/persianAsrTranscriber.ts';
import type { PersianWordToken } from '../contracts/v1_2.ts';
import { FLICKS_PER_SECOND } from './HamtaAlignmentEngine.ts';

function encodeTestWav(params: {
  sampleRateHz: number;
  channels: number;
  bitDepth: 16 | 24 | 32;
  audioFormat: 1 | 3;
  samples: Float32Array;
}): Uint8Array {
  const { sampleRateHz, channels, bitDepth, audioFormat, samples } = params;
  const bytesPerSample = bitDepth / 8;
  const totalFrames = Math.floor(samples.length / channels);
  const dataBytes = totalFrames * channels * bytesPerSample;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  const writeAscii = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, audioFormat, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRateHz, true);
  view.setUint32(28, sampleRateHz * channels * bytesPerSample, true);
  view.setUint16(32, channels * bytesPerSample, true);
  view.setUint16(34, bitDepth, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);

  let ptr = 44;
  for (let i = 0; i < totalFrames * channels; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    if (audioFormat === 3 && bitDepth === 32) {
      view.setFloat32(ptr, v, true);
    } else if (bitDepth === 16) {
      view.setInt16(ptr, Math.round(v * 32767), true);
    } else if (bitDepth === 24) {
      const iv = Math.round(v * 8388607);
      view.setUint8(ptr, iv & 0xff);
      view.setUint8(ptr + 1, (iv >> 8) & 0xff);
      view.setUint8(ptr + 2, (iv >> 16) & 0xff);
    }
    ptr += bytesPerSample;
  }
  return new Uint8Array(buf);
}

test('WAV Decoder & Resampler: decodes 16-bit, 24-bit, 32-bit float WAV and rejects corrupt headers', () => {
  const monoInput = new Float32Array(1600);
  for (let i = 0; i < monoInput.length; i++) {
    monoInput[i] = 0.4 * Math.sin((2 * Math.PI * 250 * i) / 16000);
  }

  for (const cfg of [
    { bitDepth: 16 as const, audioFormat: 1 as const },
    { bitDepth: 24 as const, audioFormat: 1 as const },
    { bitDepth: 32 as const, audioFormat: 3 as const },
  ]) {
    const wav = encodeTestWav({
      sampleRateHz: 16000,
      channels: 1,
      bitDepth: cfg.bitDepth,
      audioFormat: cfg.audioFormat,
      samples: monoInput,
    });
    const decoded = decodeAudioBufferToMonoPcm(wav);
    assert.equal(decoded.sampleRateHz, 16000);
    assert.equal(decoded.samples.length, 1600);
    assert.ok(Math.abs(decoded.samples[400] - monoInput[400]) < 0.002);
  }

  // Corrupt header rejected
  assert.throws(
    () => decodeAudioBufferToMonoPcm(new Uint8Array([0, 1, 2, 3, 4, 5])),
    /HAMTA_WAV_/,
  );

  // Lanczos-3 downsampling 48k -> 16k exact length & finite values
  const pcm48k = new Float32Array(48000).map((_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / 48000));
  const resampled = resampleTo16kMono(pcm48k, 48000);
  assert.equal(resampled.length, 16000);
  for (let i = 0; i < resampled.length; i++) {
    assert.ok(Number.isFinite(resampled[i]) && Math.abs(resampled[i]) <= 1.05);
  }
});

test('ONNX CTC Evidence Provider: guards vocab mismatch and exposes verification state', async () => {
  await assert.rejects(
    async () => {
      const p = await HamtaOnnxCtcEvidenceProvider.create({
        modelBytes: new Uint8Array([1, 2, 3]),
        tokensText: '<blk> 0\nا 1\nب 2\n',
        modelId: 'bad-vocab-test',
        modelRevision: '1.0',
        sessionFactory: async () => ({
          inputNames: ['audio_signal'],
          outputNames: ['logprobs'],
          async run() {
            // Return vocab=9 instead of expected 3
            return {
              logprobs: { dims: [1, 2, 9], data: new Float32Array(18).fill(-2) },
            };
          },
          async release() {},
        }),
      });
      await p.extractCtcEvidence({
        audioSamples: new Float32Array(16000).fill(0.05),
        sampleRateHz: 16000,
      });
    },
    /HAMTA_CTC_VOCAB_DIMENSION_MISMATCH/,
  );

  const injectedProvider = await HamtaOnnxCtcEvidenceProvider.create({
    modelBytes: new Uint8Array([1, 2, 3]),
    tokensText: '<blk> 0\nس 1\nل 2\nا 3\nم 4\n',
    modelId: 'injected-test',
    modelRevision: '1.0',
    sessionFactory: async () => ({
      inputNames: ['audio_signal'],
      outputNames: ['logprobs'],
      async run() {
        return {
          logprobs: { dims: [1, 4, 5], data: new Float32Array(20).fill(-1.6) },
        };
      },
      async release() {},
    }),
  });
  assert.equal(injectedProvider.verificationState, 'UNVERIFIED_INJECTED_SESSION');
});

test('HamtaAlignmentEngine: edge cases (empty audio, silence, abbreviations, NaN logits, chunked long CTC, AbortSignal)', async () => {
  const engine = new HamtaAlignmentEngine();

  // Empty audio & empty transcript
  const emptyRes = engine.submitAlignment({
    audioId: 'empty-1',
    audioSamples: new Float32Array(0),
    sampleRateHz: 16000,
    transcriptText: '',
    transcriptRevisionId: 'r0',
    transcriptLayer: 'VERBATIM',
  });
  assert.equal(emptyRes.backendMode, 'TIMING_UNAVAILABLE_NO_ACOUSTIC_EVIDENCE');
  assert.equal(emptyRes.timingClass, 'UNALIGNED');

  // Pure silence
  const silenceRes = engine.submitAlignment({
    audioId: 'silence-1',
    audioSamples: new Float32Array(16000),
    sampleRateHz: 16000,
    transcriptText: 'سلام دنیا',
    transcriptRevisionId: 'r_sil',
    transcriptLayer: 'VERBATIM',
  });
  assert.equal(silenceRes.backendMode, 'TIMING_UNAVAILABLE_NO_ACOUSTIC_EVIDENCE');
  assert.equal(silenceRes.timingClass, 'UNALIGNED');

  // Abbreviations & numeric expansion honesty
  const prep = preparePersianTextForAlignment('در سال ۱۴۰۴ هـ.ش Dr. را دیدم.');
  assert.ok(prep.abbreviationCount >= 2);
  assert.ok(prep.numericRiskCount >= 1);

  // Single-window long CTC (>1500 frames) with only 2 words — does NOT exercise the
  // multi-window word-partition branch (ctcInputs.length <= 4). Multi-window unequal
  // density coverage lives in Aud15HamtaIntegrity.test.ts (AC-15-015).
  const vocab = new Map<string, number>([['س', 1], ['ل', 2], ['ا', 3], ['م', 4]]);
  const totalFrames = 1600;
  const frames: Float32Array[] = [];
  for (let f = 0; f < totalFrames; f++) {
    const arr = new Float32Array(5).fill(-9);
    arr[0] = -0.05;
    if (f === 100) { arr[0] = -9; arr[1] = -0.05; }
    if (f === 110) { arr[0] = -9; arr[2] = -0.05; }
    if (f === 120) { arr[0] = -9; arr[3] = -0.05; }
    if (f === 130) { arr[0] = -9; arr[4] = -0.05; }
    // Inject NaN frame to test sanitization
    if (f === 200) { arr[0] = Number.NaN; arr[1] = Number.POSITIVE_INFINITY; }
    if (f === 1400) { arr[0] = -9; arr[1] = -0.05; }
    if (f === 1410) { arr[0] = -9; arr[2] = -0.05; }
    if (f === 1420) { arr[0] = -9; arr[3] = -0.05; }
    if (f === 1430) { arr[0] = -9; arr[4] = -0.05; }
    frames.push(arr);
  }
  const pcmLong = new Float32Array(totalFrames * 320).fill(0.1);
  const longRes = await engine.alignAsync({
    audioId: 'long-ctc-1',
    audioSamples: pcmLong,
    sampleRateHz: 16000,
    transcriptText: 'سلام سلام',
    transcriptRevisionId: 'r_long',
    transcriptLayer: 'VERBATIM',
    ctcChunkFrames: 500,
    ctcOverlapFrames: 40,
    ctcEvidence: {
      logProbsPerFrame: frames,
      frameStrideSec: 0.02,
      blankId: 0,
      charToVocabId: vocab,
      modelId: 'chunk-ctc-test',
      modelRevision: '1.0',
    },
  });
  assert.equal(longRes.effectiveGranularity, 'WORD_LEVEL');
  assert.equal(longRes.timingClass, 'ACOUSTIC_WORD_LEVEL');
  assert.equal(longRes.words.length, 2);
  assert.equal(longRes.invariantCheck.passed, true);
  assert.ok(longRes.words[1].acousticRange!.startSec > longRes.words[0].acousticRange!.endSec);

  // Mid-execution cancellation
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    () =>
      engine.alignAsync(
        {
          audioId: 'abort-1',
          audioSamples: pcmLong,
          sampleRateHz: 16000,
          transcriptText: 'سلام سلام',
          transcriptRevisionId: 'r_abort',
          transcriptLayer: 'VERBATIM',
        },
        { abortSignal: ac.signal },
      ),
    /AbortError/,
  );

  engine.dispose();
});

test('HamtaStudioAdapter: covers all 9 user edit types cleanly', () => {
  const mkTok = (id: string, text: string, startSec: number, endSec: number): PersianWordToken => ({
    id,
    trackId: 't1',
    speakerName: 'گوینده',
    originalText: text,
    normalizedText: text,
    displayText: text,
    range: {
      startFlicks: Math.round(startSec * FLICKS_PER_SECOND),
      endFlicks: Math.round(endSec * FLICKS_PER_SECOND),
    },
    confidence: 0.92,
    timingValid: true,
    alignmentSource: 'ForcedAlignment',
    alignmentGranularity: 'WORD_LEVEL',
    alignmentPrecision: 'ctc_frame_aligned',
  });

  const base = [
    mkTok('w1', 'كنيم', 0.1, 0.4),
    mkTok('w2', 'امروز', 0.5, 0.9),
    mkTok('w3', 'بررسی', 1.0, 1.4),
    mkTok('w4', 'سريع', 1.5, 1.9),
  ];

  // 1. Orthographic / ZWNJ polish & 2. Punctuation preserve timing
  const orthoRes = reconcileUserEditedTokensPreservingAcousticTiming({
    previousTokens: base,
    updatedTokens: [{ ...base[0], displayText: 'کنیم،' }, ...base.slice(1)],
  });
  assert.deepEqual(orthoRes.preservedOrthographicIds, ['w1']);
  assert.equal(orthoRes.invalidatedTokenIds.length, 0);

  // 3. Replace & 4. Numeric edit invalidate timing
  const replaceRes = reconcileUserEditedTokensPreservingAcousticTiming({
    previousTokens: base,
    updatedTokens: [base[0], { ...base[1], displayText: '۱۴۰۵' }, base[2], base[3]],
  });
  assert.deepEqual(replaceRes.invalidatedTokenIds, ['w2']);
  assert.equal(replaceRes.tokens[1].timingValid, false);

  // 5. Split
  const splitOut = applyTokenSplitEdit({
    tokens: base,
    tokenId: 'w2',
    splitParts: ['ام', 'روز'],
  });
  const splitRec = reconcileUserEditedTokensPreservingAcousticTiming({
    previousTokens: base,
    updatedTokens: splitOut,
  });
  assert.equal(splitOut.length, 5);
  assert.equal(splitRec.invalidatedTokenIds.length, 2);

  // 6. Merge
  const mergeOut = applyTokenMergeEdit({
    tokens: base,
    tokenIds: ['w2', 'w3'],
    useZwnjJoin: true,
  });
  const mergeRec = reconcileUserEditedTokensPreservingAcousticTiming({
    previousTokens: base,
    updatedTokens: mergeOut,
  });
  assert.equal(mergeOut.length, 3);
  assert.equal(mergeRec.deletedTokenIds.length, 2);
  assert.equal(mergeRec.invalidatedTokenIds.length, 1);

  // 7. Insert
  const insertOut = applyTokenInsertAfterEdit({
    tokens: base,
    afterTokenId: 'w1',
    text: 'باید',
  });
  const insertRec = reconcileUserEditedTokensPreservingAcousticTiming({
    previousTokens: base,
    updatedTokens: insertOut,
  });
  assert.equal(insertOut.length, 5);
  assert.equal(insertRec.insertedTokenIds.length, 1);

  // 8. Delete
  const deleteOut = [base[0], base[2], base[3]];
  const deleteRec = reconcileUserEditedTokensPreservingAcousticTiming({
    previousTokens: base,
    updatedTokens: deleteOut,
  });
  assert.deepEqual(deleteRec.deletedTokenIds, ['w2']);

  // 9. Reorder
  const reorderOut = applyTokenReorderEdit({
    tokens: base,
    tokenId: 'w4',
    targetIndex: 0,
  });
  const reorderRec = reconcileUserEditedTokensPreservingAcousticTiming({
    previousTokens: base,
    updatedTokens: reorderOut,
  });
  assert.ok(reorderRec.reorderedTokenIds.includes('w4'));
  assert.ok(reorderRec.invalidatedTokenIds.includes('w4'));
});

test('HamtaBenchmarkSuite: anti-leakage Gold approval rules, TextGrid import, runner, regression & reports', async () => {
  const suite = new HamtaBenchmarkSuite();
  const seeded = buildDefaultBenchmarkCalibrationFixtures(suite);

  // Honest status when only synthetic fixtures exist
  assert.equal(seeded.snapshot.goldCorpusStatus.status, 'NOT_MEASURED_NO_GOLD_CORPUS_ON_DISK');

  // Anti-leakage: synthetic fixture NEVER allowed into APPROVED_GOLD
  assert.throws(
    () =>
      suite.approveGoldAnnotation({
        sampleId: seeded.sampleIds[0],
        reviewerId: 'rev_1',
      }),
    /HAMTA_BENCHMARK_GOLD_APPROVAL_BLOCKED_NON_HUMAN_SOURCE/,
  );

  // Register real human WAV + valid Praat TextGrid & test approval lifecycle
  const wavBytes = encodeTestWav({
    sampleRateHz: 16000,
    channels: 1,
    bitDepth: 16,
    audioFormat: 1,
    samples: new Float32Array(32000).map((_, i) => (i > 3200 && i < 24000 ? 0.3 * Math.sin((2 * Math.PI * 200 * i) / 16000) : 0)),
  });
  const wavSample = suite.registerAudioSampleFromWav({
    sampleId: 'gold_human_wav_01',
    title: 'Human Annotated Sample 01',
    category: 'CLEAN_STUDIO',
    wavBytes,
    transcriptText: 'سلام دنیا',
  });

  // Invalid overlapping boundaries blocked from review submission
  suite.setSampleAnnotation({
    sampleId: wavSample.sampleId,
    source: 'HUMAN_ANNOTATOR',
    words: [
      { word: 'سلام', startSec: 0.2, endSec: 0.8 },
      { word: 'دنیا', startSec: 0.7, endSec: 1.3 },
    ],
  });
  assert.throws(
    () => suite.submitAnnotationForReview(wavSample.sampleId),
    /HAMTA_BENCHMARK_INVALID_ANNOTATION_FOR_REVIEW/,
  );

  // Valid TextGrid import + review + approve -> transitions corpus to GOLD_CORPUS_PRESENT
  const tg = [
    'File type = "ooTextFile"',
    'Object class = "TextGrid"',
    'xmin = 0',
    'xmax = 2.0',
    'tiers? <exists>',
    'size = 1',
    'item []:',
    '    item [1]:',
    '        class = "IntervalTier"',
    '        name = "words"',
    '        xmin = 0',
    '        xmax = 2.0',
    '        intervals: size = 3',
    '        intervals [1]:',
    '            xmin = 0.0',
    '            xmax = 0.2',
    '            text = ""',
    '        intervals [2]:',
    '            xmin = 0.2',
    '            xmax = 0.7',
    '            text = "سلام"',
    '        intervals [3]:',
    '            xmin = 0.8',
    '            xmax = 1.4',
    '            text = "دنیا"',
  ].join('\n');
  suite.importTextGridAnnotation({
    sampleId: wavSample.sampleId,
    textGridContent: tg,
    source: 'EXTERNAL_TEXTGRID',
  });
  suite.submitAnnotationForReview(wavSample.sampleId);
  const approved = suite.approveGoldAnnotation({
    sampleId: wavSample.sampleId,
    reviewerId: 'linguist_1',
    notes: 'Verified boundaries on spectrogram',
  });
  assert.equal(approved.reviewState, 'APPROVED_GOLD');

  const goldSnap = suite.createDatasetSnapshot({
    name: 'Verified Subset',
    version: '1.0.0',
    sampleIds: [wavSample.sampleId],
  });
  assert.equal(goldSnap.goldCorpusStatus.status, 'GOLD_CORPUS_PRESENT');
  assert.equal(goldSnap.approvedGoldCount, 1);

  const run1 = await suite.runBenchmark({
    snapshot: goldSnap,
    strategies: ['VAD_SEGMENT_ANCHORED'],
  });
  const run2 = await suite.runBenchmark({
    snapshot: goldSnap,
    strategies: ['VAD_SEGMENT_ANCHORED'],
  });
  const reg = suite.compareRegressionRuns({
    baseline: run1,
    current: run2,
    strategyId: 'VAD_SEGMENT_ANCHORED',
  });
  assert.equal(reg.passed, true);

  const jsonOut = suite.exportReportJson(run1, reg);
  const csvOut = suite.exportReportCsv(run1);
  const mdOut = suite.exportReportMarkdown(run1, reg);
  assert.ok(jsonOut.includes('hamta.alignment.benchmark.report.v1'));
  assert.ok(csvOut.includes('gold_human_wav_01'));
  assert.ok(mdOut.includes('GOLD_CORPUS_PRESENT'));
});

test('Exporters: subtitleExporter preserves SEGMENT_LEVEL timingClass and CTM blocks non-acoustic words', () => {
  const segExport = exportTranscript({
    format: 'json',
    segments: [
      {
        id: 'seg1',
        startSec: 0.2,
        endSec: 1.4,
        text: 'متن تست',
        timingClass: 'SEGMENT_LEVEL',
        timestampGranularity: 'SEGMENT',
        words: [{ word: 'متن', startSec: 0.2, endSec: 0.8 }],
      },
    ],
  });
  const parsed = JSON.parse(segExport.content);
  assert.equal(parsed.segments[0].timestampGranularity, 'SEGMENT');
  assert.equal(parsed.segments[0].timingClass, 'SEGMENT_LEVEL');

  const nonAcousticTokens: PersianWordToken[] = [
    {
      id: 'tok_seg',
      trackId: 't1',
      speakerName: 'گوینده',
      originalText: 'سلام',
      normalizedText: 'سلام',
      displayText: 'سلام',
      range: { startFlicks: 100_000, endFlicks: 400_000 },
      confidence: 0,
      timingValid: false,
      alignmentSource: 'SegmentAnchored',
      alignmentGranularity: 'SEGMENT_LEVEL',
      alignmentPrecision: 'segment_anchored',
    },
  ];
  assert.throws(
    () => exportTranscriptToNistCtm(nonAcousticTokens),
    /NIST_CTM_REQUIRES_ACOUSTIC_WORD_ALIGNMENT/,
  );
});

test('12-Point Human Annotation Audit catches overlaps, OOB, Arabic variants, punctuation, numerics, missing/extra words, and uncovered speech', () => {
  const mkRegion = (startSec: number, endSec: number) => ({
    regionIndex: 0,
    startSample: Math.round(startSec * 16000),
    endSample: Math.round(endSec * 16000),
    startSec,
    endSec,
    durationMs: (endSec - startSec) * 1000,
    rmsDbfs: -14,
    peakDbfs: -6,
    spectralFlatness: 0.2,
    interval: {
      startSample: Math.round(startSec * 16000),
      endSample: Math.round(endSec * 16000),
      sampleRateHz: 16000,
      startSec,
      endSec,
      durationMs: (endSec - startSec) * 1000,
      startFlicks: Math.round(startSec * FLICKS_PER_SECOND),
      endFlicks: Math.round(endSec * FLICKS_PER_SECOND),
      intervalSemantics: 'HALF_OPEN_[startSample,endSample)' as const,
    },
  });

  const audit = auditHumanAnnotationAgainstTranscript({
    transcriptText: 'سلام کتاب ۱۲۳ دنیای زیبا',
    audioDurationSec: 2.0,
    speechRegions: [mkRegion(1.5, 1.9)],
    words: [
      { word: 'سلام', startSec: 0.1, endSec: 0.5 },
      { word: 'كتاب', startSec: 0.45, endSec: 0.8 }, // overlaps prev by 50ms + Arabic ك
      { word: '،', startSec: 0.82, endSec: 0.9 }, // punctuation annotated as word
      { word: '۱۲۳', startSec: 1.1, endSec: 1.4 }, // numeric expansion needed + pause gap (0.2s)
      { word: 'اضافی', startSec: 1.45, endSec: 2.25 }, // extra word + out-of-bounds (>2.05s)
    ],
  });

  assert.equal(audit.validBoundaries, false);
  assert.equal(audit.overlaps.length, 1);
  assert.ok(Math.abs(audit.overlaps[0].overlapMs - 50) < 1);
  assert.deepEqual(audit.outOfBoundsIndices, [4]);
  assert.equal(audit.arabicVariantWarnings.length, 1);
  assert.deepEqual(audit.punctuationTokensInAnnotation, ['،']);
  assert.deepEqual(audit.numericTokensRequiringExpansion, ['۱۲۳']);
  assert.equal(audit.pauseGaps.length, 1);
  assert.ok(audit.missingWords.includes('دنیای'));
  assert.ok(audit.missingWords.includes('زیبا'));
  assert.ok(audit.extraWords.includes('اضافی'));
  assert.equal(audit.uncoveredSpeechRegionsCount, 0); // 1.45..2.25 covers 1.5..1.9
  assert.equal(audit.readyForGoldApproval, false);

  const uncoveredAudit = auditHumanAnnotationAgainstTranscript({
    transcriptText: 'سلام',
    audioDurationSec: 2.0,
    speechRegions: [mkRegion(1.2, 1.7)],
    words: [{ word: 'سلام', startSec: 0.1, endSec: 0.4 }],
  });
  assert.equal(uncoveredAudit.uncoveredSpeechRegionsCount, 1);
  assert.equal(uncoveredAudit.readyForGoldApproval, false);
});

test('Gold Governance: Speaker/Session split leakage guard, independent reviewer, immutable Gold versioning, batch shift & persistence', async () => {
  const suite = new HamtaBenchmarkSuite();
  const mkWav = (freq: number) =>
    encodeTestWav({
      sampleRateHz: 16000,
      channels: 1,
      bitDepth: 16,
      audioFormat: 1,
      samples: new Float32Array(24000).map((_, i) => 0.25 * Math.sin((2 * Math.PI * freq * i) / 16000)),
    });

  suite.registerAudioSampleFromWav({
    sampleId: 's_a1',
    title: 'Spk A Utterance 1',
    category: 'CLEAN_STUDIO',
    wavBytes: mkWav(210),
    transcriptText: 'سلام ایران',
    speakerId: 'spk_a',
    sessionId: 'sess_1',
    split: 'TRAIN',
  });
  suite.registerAudioSampleFromWav({
    sampleId: 's_a2',
    title: 'Spk A Utterance 2',
    category: 'CLEAN_STUDIO',
    wavBytes: mkWav(260),
    transcriptText: 'صبح بخیر',
    speakerId: 'spk_a',
    sessionId: 'sess_2',
    split: 'UNASSIGNED',
  });
  suite.registerAudioSampleFromWav({
    sampleId: 's_b1',
    title: 'Spk B Utterance 1',
    category: 'COLLOQUIAL_CONVERSATIONAL',
    wavBytes: mkWav(330),
    transcriptText: 'خونه خوبه',
    speakerId: 'spk_b',
    sessionId: 'sess_3',
    split: 'UNASSIGNED',
  });

  // Same speaker in different split MUST be rejected
  assert.throws(
    () => suite.assignSampleSplit('s_a2', 'TEST'),
    /HAMTA_BENCHMARK_SPLIT_LEAKAGE_DETECTED/,
  );

  // Auto disjoint splits guarantees 0 speaker/session collisions
  const splitReport = suite.autoAssignDisjointSplits({ trainRatio: 0.5, valRatio: 0.0 });
  assert.equal(splitReport.passed, true);
  assert.equal(
    suite.getSample('s_a1')?.split,
    suite.getSample('s_a2')?.split,
  );

  // Human annotation + batch shift + self-approval block + reject + independent approve + immutable fork
  suite.setSampleAnnotation({
    sampleId: 's_a1',
    source: 'HUMAN_ANNOTATOR',
    annotatorId: 'annotator_ali',
    words: [
      { word: 'سلام', startSec: 0.1, endSec: 0.45 },
      { word: 'ایران', startSec: 0.55, endSec: 0.95 },
    ],
  });
  const annIds = suite.getAnnotation('s_a1')!.words.map((w) => w.annotationId);
  const shifted = suite.applyBatchShiftToWords({
    sampleId: 's_a1',
    annotationIds: [annIds[1]],
    deltaMs: 50,
    annotatorId: 'annotator_ali',
  });
  assert.ok(Math.abs(shifted.words[1].startSec - 0.6) < 0.001);

  suite.submitAnnotationForReview('s_a1', 'annotator_ali');
  assert.throws(
    () =>
      suite.approveGoldAnnotation({
        sampleId: 's_a1',
        reviewerId: 'annotator_ali',
      }),
    /HAMTA_BENCHMARK_SELF_APPROVAL_FORBIDDEN/,
  );

  const rejected = suite.rejectAnnotation({
    sampleId: 's_a1',
    reviewerId: 'reviewer_sara',
    reason: 'Adjust offset by 20ms',
  });
  assert.equal(rejected.reviewState, 'REJECTED');

  suite.submitAnnotationForReview('s_a1', 'annotator_ali');
  const goldV1 = suite.approveGoldAnnotation({
    sampleId: 's_a1',
    reviewerId: 'reviewer_sara',
    notes: 'Gold v1 clean',
  });
  assert.equal(goldV1.reviewState, 'APPROVED_GOLD');
  assert.equal(goldV1.activeGoldVersion, 1);

  // Editing an APPROVED_GOLD annotation forks DRAFT rev while keeping immutable v1 intact!
  const forked = suite.setSampleAnnotation({
    sampleId: 's_a1',
    source: 'HUMAN_ANNOTATOR',
    annotatorId: 'annotator_ali',
    words: [
      { word: 'سلام', startSec: 0.12, endSec: 0.45 },
      { word: 'ایران', startSec: 0.6, endSec: 1.0 },
    ],
  });
  assert.equal(forked.reviewState, 'DRAFT');
  assert.equal(forked.goldHistory.length, 1);
  assert.equal(suite.getLatestApprovedGoldVersion('s_a1')?.versionNumber, 1);
  assert.equal(suite.getLatestApprovedGoldVersion('s_a1')?.words[0].startSec, 0.1);

  // Workspace serialization + Persistence round-trip
  const persistence = new InMemoryBenchmarkPersistence();
  await persistence.save(suite.serializeWorkspace());
  const loadedState = await persistence.load();
  assert.ok(loadedState);
  const restoredSuite = HamtaBenchmarkSuite.fromSerializedState(loadedState!);
  assert.equal(restoredSuite.listSamples().length, 3);
  assert.equal(restoredSuite.getLatestApprovedGoldVersion('s_a1')?.versionNumber, 1);
  assert.ok(restoredSuite.listDatasetChangeLog().length >= 5);
});

test('Real Workspace WAV Cycle: decodes FLEURS Persian audio honestly without fabricating Gold', async () => {
  const wavPath = path.resolve(process.cwd(), 'e2e/fixtures/shahab-fleurs-fa-ir-test.wav');
  if (!fs.existsSync(wavPath)) return;

  const wavBytes = new Uint8Array(fs.readFileSync(wavPath));
  const suite = new HamtaBenchmarkSuite();
  const sample = suite.registerAudioSampleFromWav({
    sampleId: 'fleurs_fa_test_01',
    title: 'FLEURS Persian Real Speech Fixture',
    category: 'CLEAN_STUDIO',
    speechStyle: 'CLEAN_READ',
    wavBytes,
    transcriptText: 'کشتی گیران همکار نیز به لونا ادای احترام کردند',
    transcriptSource: 'HUMAN_TRANSCRIPTION',
    speakerId: 'fleurs_spk_01',
    sessionId: 'fleurs_fa_ir_test',
    split: 'TEST',
    licenseInfo: {
      licenseName: 'CC-BY-4.0 (Google FLEURS)',
      rightsVerified: true,
      evaluationAllowed: true,
    },
  });

  assert.equal(sample.sampleRateHz, 16000);
  assert.ok(sample.durationSec > 1.0);

  const snap = suite.createDatasetSnapshot({
    name: 'FLEURS Real Check',
    version: '1.0.0',
  });
  // Zero human Gold annotations exist on disk -> MUST remain honest NOT_MEASURED
  assert.equal(snap.goldCorpusStatus.status, 'NOT_MEASURED_NO_GOLD_CORPUS_ON_DISK');

  const run = await suite.runBenchmark({
    snapshot: snap,
    onlyApprovedGold: false,
    strategies: ['VAD_SEGMENT_ANCHORED', 'CTC_VITERBI'],
  });
  assert.equal(run.snapshotSha256, snap.snapshotSha256);
  assert.equal(run.sampleRuns.length, 2);
  assert.equal(run.sampleRuns[0].goldVerified, false);
  const vadAgg = run.strategySummaries.VAD_SEGMENT_ANCHORED!;
  const ctcAgg = run.strategySummaries.CTC_VITERBI!;
  assert.ok(vadAgg && ctcAgg);
  assert.equal(vadAgg.failureRate, 0);
  assert.equal(ctcAgg.failureRate, 1);
  assert.equal(ctcAgg.strategyAvailability, 'UNAVAILABLE_MISSING_WEIGHTS');
  assert.equal(vadAgg.strategyAvailability, 'RUNNABLE_BASELINE');
  assert.equal(vadAgg.timingProvenanceClass, 'SEGMENT_ANCHORED_OR_ESTIMATED');
  assert.equal(vadAgg.categoryBreakdown.length, 10);
  assert.equal(vadAgg.boundaryDistribution.length, 5);
});

test('Strict APPROVED_GOLD Filter: default runBenchmark excludes Draft, In-Review, Rejected, Synthetic & No-Annotation samples', async () => {
  const suite = new HamtaBenchmarkSuite();
  buildDefaultBenchmarkCalibrationFixtures(suite);

  const mkWav = (freq: number) =>
    encodeTestWav({
      sampleRateHz: 16000,
      channels: 1,
      bitDepth: 16,
      audioFormat: 1,
      samples: new Float32Array(24000).map((_, i) =>
        i > 2000 && i < 20000 ? 0.3 * Math.sin((2 * Math.PI * freq * i) / 16000) : 0,
      ),
    });

  suite.registerAudioSampleFromWav({
    sampleId: 'sample_draft',
    title: 'Draft Sample',
    category: 'CLEAN_STUDIO',
    wavBytes: mkWav(210),
    transcriptText: 'سلام',
  });
  suite.setSampleAnnotation({
    sampleId: 'sample_draft',
    source: 'HUMAN_ANNOTATOR',
    annotatorId: 'a1',
    words: [{ word: 'سلام', startSec: 0.15, endSec: 1.2 }],
  });

  suite.registerAudioSampleFromWav({
    sampleId: 'sample_in_review',
    title: 'Review Sample',
    category: 'CLEAN_STUDIO',
    wavBytes: mkWav(240),
    transcriptText: 'درود',
  });
  suite.setSampleAnnotation({
    sampleId: 'sample_in_review',
    source: 'HUMAN_ANNOTATOR',
    annotatorId: 'a1',
    words: [{ word: 'درود', startSec: 0.15, endSec: 1.2 }],
  });
  suite.submitAnnotationForReview('sample_in_review', 'a1');

  suite.registerAudioSampleFromWav({
    sampleId: 'sample_rejected',
    title: 'Rejected Sample',
    category: 'CLEAN_STUDIO',
    wavBytes: mkWav(270),
    transcriptText: 'آزمون',
  });
  suite.setSampleAnnotation({
    sampleId: 'sample_rejected',
    source: 'HUMAN_ANNOTATOR',
    annotatorId: 'a1',
    words: [{ word: 'آزمون', startSec: 0.15, endSec: 1.2 }],
  });
  suite.submitAnnotationForReview('sample_rejected', 'a1');
  suite.rejectAnnotation({ sampleId: 'sample_rejected', reviewerId: 'rev_1', reason: 'Fix boundary' });

  suite.registerAudioSampleFromWav({
    sampleId: 'sample_gold_approved',
    title: 'Approved Gold Sample',
    category: 'CLEAN_STUDIO',
    wavBytes: mkWav(300),
    transcriptText: 'همتا',
  });
  suite.setSampleAnnotation({
    sampleId: 'sample_gold_approved',
    source: 'HUMAN_ANNOTATOR',
    annotatorId: 'a1',
    words: [{ word: 'همتا', startSec: 0.125, endSec: 1.25, ambiguous: true, ambiguityNote: 'تردید کوتاه' }],
  });
  suite.submitAnnotationForReview('sample_gold_approved', 'a1');
  suite.approveGoldAnnotation({
    sampleId: 'sample_gold_approved',
    reviewerId: 'reviewer_independent',
    notes: 'Exact wave onset/offset',
  });

  const run = await suite.runBenchmark({
    strategies: ['VAD_SEGMENT_ANCHORED', 'CTC_VITERBI'],
  });

  assert.equal(run.onlyApprovedGoldEnforced, true);
  assert.deepEqual(
    Array.from(new Set(run.sampleRuns.map((r) => r.sampleId))),
    ['sample_gold_approved'],
  );
  assert.equal(run.excludedSamplesSummary?.syntheticFixture, 2);
  assert.equal(run.excludedSamplesSummary?.draft, 1);
  assert.equal(run.excludedSamplesSummary?.inReview, 1);
  assert.equal(run.excludedSamplesSummary?.rejected, 1);

  const vadEntry = run.sampleRuns.find((r) => r.strategyId === 'VAD_SEGMENT_ANCHORED')!;
  assert.equal(vadEntry.reviewerId, 'reviewer_independent');
  assert.equal(vadEntry.goldVersionUsed, 1);
  assert.equal(vadEntry.timingProvenanceClass, 'SEGMENT_ANCHORED_OR_ESTIMATED');
  assert.deepEqual(vadEntry.report.omittedWords, ['همتا']);
  assert.equal(vadEntry.report.ambiguousWords.length, 1);
  assert.equal(vadEntry.report.ambiguousWords[0].origin, 'HUMAN_GOLD_FLAGGED');
  assert.ok(vadEntry.report.segmentAnchorEval !== null);
  assert.ok(vadEntry.report.segmentAnchorEval!.speechSpanCoverageRatio! > 0.8);
});


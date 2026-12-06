import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWordTimingsFromTokens, type LocalNeuralTranscriptionResult } from '../LocalSherpaNeuralEngine';
import { buildTranscriptDocumentFromNeuralResult, SHAHAB_FA_LITE_MANIFEST } from '../ShahabModelManifest';
import { buildStreamingWordsFromSherpaTokens } from '../NativeSherpaStreamingRecognizer';

test('SHAHAB uses native CTC token durations for word ends instead of stretching the final word to the chunk boundary', () => {
  const words = buildWordTimingsFromTokens(
    ['▁سلام', '▁دنیا', '▁خوب'],
    [0.1, 0.6, 1.0],
    [0.32, 0.28, 0.4],
    5,
    10,
  );

  assert.deepEqual(words, [
    { word: 'سلام', startSec: 5.1, endSec: 5.42 },
    { word: 'دنیا', startSec: 5.6, endSec: 5.88 },
    { word: 'خوب', startSec: 6, endSec: 6.4 },
  ]);
  assert.ok(words.at(-1)!.endSec < 10, 'the last word must end at its acoustic token duration, not at chunk end');
});

test('SHAHAB combines SentencePiece continuation tokens and preserves measured acoustic spans', () => {
  const words = buildWordTimingsFromTokens(
    ['▁آوا', 'پرداز', '▁فارس', 'ی'],
    [0.2, 0.31, 0.8, 0.94],
    [0.11, 0.16, 0.14, 0.10],
    2,
    8,
  );

  assert.deepEqual(words, [
    { word: 'آواپرداز', startSec: 2.2, endSec: 2.47 },
    { word: 'فارسی', startSec: 2.8, endSec: 3.04 },
  ]);
});

test('SHAHAB rejects non-monotonic, overlapping, and out-of-window native token spans', () => {
  assert.deepEqual(
    buildWordTimingsFromTokens(['▁سلام', '▁دنیا'], [0.4, 0.2], [0.1, 0.1], 0, 2),
    [],
  );
  assert.deepEqual(
    buildWordTimingsFromTokens(['▁سلام', '▁دنیا'], [0.1, 0.2], [0.5, 0.4], 0, 2),
    [],
  );
  assert.deepEqual(
    buildWordTimingsFromTokens(['▁سلام'], [0.4], [0.3], 0, 0.6),
    [],
  );
});

test('SHAHAB refuses fabricated word timing when native CTC durations are absent or invalid', () => {
  assert.deepEqual(buildWordTimingsFromTokens(['▁سلام'], [0.1], undefined, 0, 10), []);
  assert.deepEqual(buildWordTimingsFromTokens(['▁سلام'], [0.1], [0], 0, 10), []);
  assert.deepEqual(buildWordTimingsFromTokens(['▁سلام'], [Number.NaN], [0.2], 0, 10), []);
  assert.deepEqual(buildWordTimingsFromTokens(['▁سلام'], [0.1, 0.2], [0.2], 0, 10), []);
});

test('SHAHAB lightweight server manifest selects the pinned Shenava-Rizeh INT8 artifacts', () => {
  assert.equal(SHAHAB_FA_LITE_MANIFEST.provenance.upstreamModelId, 'Reza2kn/Shenava-Rizeh');
  assert.equal(SHAHAB_FA_LITE_MANIFEST.quantization, 'INT8');
  assert.equal(SHAHAB_FA_LITE_MANIFEST.version, '1.0.0-baseline.shenava-rizeh-int8');
  assert.deepEqual(SHAHAB_FA_LITE_MANIFEST.files.map((file) => ({
    filename: file.filename,
    expectedBytes: file.expectedBytes,
    sha256Hex: file.sha256Hex,
  })), [
    {
      filename: 'model.int8.onnx',
      expectedBytes: 38_183_269,
      sha256Hex: '6bdd4ab80626ddfe0b19338a5c96fcc4f2021ad78899cece20a805a48dc5250d',
    },
    {
      filename: 'tokens.txt',
      expectedBytes: 12_236,
      sha256Hex: '8e192963f6e666dfa5721e5cbd4710bc1ef592460a45f08cefc94b2db16a6954',
    },
  ]);
});

test('SHAHAB never invents per-word timestamps from a segment-only transcript', () => {
  const neuralResult = {
    modelId: 'Reza2kn/Shenava-Rizeh',
    architecture: 'nemo-ctc',
    quantization: 'INT8',
    offlineVerified: true,
    durationSec: 2,
    processingTimeMs: 200,
    realTimeFactor: 0.1,
    dominantLanguage: 'fa',
    rawText: 'سلام دنیا',
    normalizedByProfile: { 'FA-STRICT-V1': 'سلام دنیا' },
    timestampGranularity: 'SEGMENT',
    segments: [{
      id: 'seg-1',
      index: 0,
      startSec: 0.2,
      endSec: 1.8,
      text: 'سلام دنیا',
      normalizedByProfile: { 'FA-STRICT-V1': 'سلام دنیا' },
      language: 'fa',
      timestampGranularity: 'SEGMENT',
      words: [],
    }],
    sampleRateHz: 16000,
    channelCount: 1,
    audioSha256: 'a'.repeat(64),
  } as unknown as LocalNeuralTranscriptionResult;

  const transcript = buildTranscriptDocumentFromNeuralResult({
    neuralResult,
    sourceAudioId: 'audio-1',
    sourceAudioHash: 'a'.repeat(64),
    sourceSampleRate: 16000,
    totalSourceSamples: 32000,
    modelId: 'shahab-fa-lite',
    modelVersion: SHAHAB_FA_LITE_MANIFEST.version,
  });

  assert.equal(transcript.rawText, 'سلام دنیا');
  assert.equal(transcript.timestampGranularity, 'SEGMENT');
  assert.deepEqual(transcript.tokens, []);
});


test('native streaming SHERPA does not infer word ends from token onsets alone', () => {
  const base = {
    segmentId: 'stream-segment',
    tokens: ['▁سلام', '▁دنیا'],
    timestamps: [0.1, 0.6],
    durations: undefined,
    windowStartSample16k: 16_000,
    windowEndSample16k: 160_000,
    sourceSampleRateHz: 16_000,
  };

  assert.deepEqual(buildStreamingWordsFromSherpaTokens(base), []);
  assert.deepEqual(
    buildStreamingWordsFromSherpaTokens({ ...base, durations: [0.32, 0.28] }).map((word) => ({
      word: word.word,
      startSec: word.startSec,
      endSec: word.endSec,
    })),
    [
      { word: 'سلام', startSec: 1.1, endSec: 1.42 },
      { word: 'دنیا', startSec: 1.6, endSec: 1.88 },
    ],
  );
});

test('native streaming SHERPA rejects incomplete, non-finite, non-monotonic, and out-of-window token spans', () => {
  const base = {
    segmentId: 'stream-segment',
    tokens: ['▁سلام', '▁دنیا'],
    timestamps: [0.1, 0.6],
    durations: [0.32, 0.28],
    windowStartSample16k: 16_000,
    windowEndSample16k: 160_000,
    sourceSampleRateHz: 16_000,
  };

  assert.deepEqual(buildStreamingWordsFromSherpaTokens({ ...base, durations: undefined }), []);
  assert.deepEqual(buildStreamingWordsFromSherpaTokens({ ...base, durations: [0.32] }), []);
  assert.deepEqual(buildStreamingWordsFromSherpaTokens({ ...base, durations: [0.32, Number.NaN] }), []);
  assert.deepEqual(buildStreamingWordsFromSherpaTokens({ ...base, timestamps: [0.6, 0.1] }), []);
  assert.deepEqual(buildStreamingWordsFromSherpaTokens({ ...base, durations: [0.8, 0.28] }), []);
  assert.deepEqual(buildStreamingWordsFromSherpaTokens({ ...base, durations: [0.32, 9] }), []);
});

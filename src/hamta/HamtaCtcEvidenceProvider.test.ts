import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeLogMelSpectrogram80,
  HamtaOnnxCtcEvidenceProvider,
  parseCtcTokensText,
  parseExternalCtcEvidenceJson,
  resampleTo16kMono,
} from './HamtaCtcEvidenceProvider.ts';
import { HamtaAlignmentEngine } from './HamtaAlignmentEngine.ts';

test('HamtaCtcEvidenceProvider: parses tokens.txt & detects blank token reliably', () => {
  const vocab = parseCtcTokensText('<blk> 0\nس 1\nل 2\nا 3\nم 4\n');
  assert.equal(vocab.vocabSize, 5);
  assert.equal(vocab.blankId, 0);
  assert.equal(vocab.charToVocabId.get('س'), 1);
  assert.equal(vocab.charToVocabId.get('م'), 4);
});

test('HamtaCtcEvidenceProvider: resamples 48kHz -> 16kHz & computes finite 80-bin Log-Mel spectrogram', () => {
  const sr = 48_000;
  const pcm48k = new Float32Array(sr); // 1 second
  for (let i = 0; i < sr; i++) {
    pcm48k[i] = 0.3 * Math.sin((2 * Math.PI * 300 * i) / sr);
  }
  const pcm16k = resampleTo16kMono(pcm48k, sr);
  assert.equal(pcm16k.length, 16_000);

  const mel = computeLogMelSpectrogram80(pcm16k);
  assert.equal(mel.numMelBins, 80);
  assert.ok(mel.numFrames >= 90);
  for (let i = 0; i < mel.features.length; i++) {
    assert.ok(Number.isFinite(mel.features[i]), `Non-finite mel feature at ${i}`);
  }
});

test('HamtaCtcEvidenceProvider: chunked extraction + cancellation + disposal with injected ORT session', async () => {
  let released = false;
  const provider = await HamtaOnnxCtcEvidenceProvider.create({
    modelBytes: new Uint8Array([1, 2, 3, 4]),
    tokensText: '<blk> 0\nس 1\nل 2\nا 3\nم 4\n',
    modelId: 'injected-ctc-test',
    modelRevision: '1.0',
    chunkDurationSec: 2,
    sessionFactory: async () => ({
      inputNames: ['audio_signal', 'length'],
      outputNames: ['logprobs'],
      async run() {
        // Return 5 frames covering `<blk> س ل ا م`
        const data = new Float32Array([
          0, -9, -9, -9, -9,
          -9, 0, -9, -9, -9,
          -9, -9, 0, -9, -9,
          -9, -9, -9, 0, -9,
          -9, -9, -9, -9, 0,
        ]);
        return {
          logprobs: {
            dims: [1, 5, 5],
            data,
          },
        };
      },
      async release() {
        released = true;
      },
    }),
  });

  const progressEvents: number[] = [];
  const pcm = new Float32Array(16_000 * 3).fill(0.05);
  const ev = await provider.extractCtcEvidence({
    audioSamples: pcm,
    sampleRateHz: 16_000,
    onProgress: ({ completedChunks, totalChunks }) => {
      assert.equal(totalChunks, 2);
      progressEvents.push(completedChunks);
    },
  });

  assert.deepEqual(progressEvents, [1, 2]);
  assert.equal(ev.logProbsPerFrame.length, 10);
  assert.equal(ev.blankId, 0);

  // Feed extracted evidence directly into HamtaAlignmentEngine
  const engine = new HamtaAlignmentEngine();
  const aligned = engine.submitAlignment({
    audioId: 'ctc-onnx-e2e',
    audioSamples: pcm,
    sampleRateHz: 16_000,
    transcriptText: 'سلام',
    transcriptRevisionId: 'r_onnx',
    transcriptLayer: 'VERBATIM',
    ctcEvidence: ev,
  });
  assert.equal(aligned.effectiveGranularity, 'WORD_LEVEL');
  assert.equal(aligned.words[0].status, 'ALIGNED');

  // Verify AbortSignal stops extraction cleanly
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    () =>
      provider.extractCtcEvidence({
        audioSamples: pcm,
        sampleRateHz: 16_000,
        abortSignal: ac.signal,
      }),
    /AbortError/,
  );

  await provider.dispose();
  assert.equal(released, true);
});

test('parseExternalCtcEvidenceJson: parses logits + normalizes to log-probs & rejects malformed tensors', () => {
  const validJson = JSON.stringify({
    modelId: 'ext-ctc',
    modelRevision: '2.0',
    frameStrideSec: 0.02,
    blankId: 0,
    charToVocabId: { ا: 1, ب: 2 },
    logits: [
      [5.0, 0.0, 0.0],
      [0.0, 5.0, 0.0],
      [0.0, 0.0, 5.0],
    ],
  });
  const parsed = parseExternalCtcEvidenceJson(validJson);
  assert.equal(parsed.logProbsPerFrame.length, 3);
  assert.ok(parsed.logProbsPerFrame[0][0] <= 0 && parsed.logProbsPerFrame[0][0] > -0.1);
  assert.equal(parsed.charToVocabId.get('ا'), 1);

  assert.throws(
    () =>
      parseExternalCtcEvidenceJson(
        JSON.stringify({
          charToVocabId: { ا: 1 },
          logProbsPerFrame: [[0, -1], [0]],
        }),
      ),
    /HAMTA_CTC_JSON_RAGGED_FRAME/,
  );
});

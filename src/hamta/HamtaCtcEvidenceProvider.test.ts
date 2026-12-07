import test from 'node:test';
import assert from 'node:assert/strict';
import * as ort from 'onnxruntime-web';
import {
  HamtaOnnxCtcEvidenceProvider,
  inspectOnnxCtcModelContract,
  parseExternalCtcEvidenceJson,
  parseTokensTxtVocab,
  resampleMonoTo16k,
  type OnnxSessionLike,
} from './HamtaCtcEvidenceProvider.ts';

test('resampleMonoTo16k anti-aliases 48kHz signals: preserves 440Hz speech tone and attenuates 18kHz above-Nyquist alias', () => {
  const sr = 48_000;
  const durSec = 0.5;
  const n = Math.floor(sr * durSec);
  const lowTone = new Float32Array(n);
  const highAliasTone = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    lowTone[i] = Math.sin((2 * Math.PI * 440 * i) / sr);
    highAliasTone[i] = Math.sin((2 * Math.PI * 18_000 * i) / sr);
  }

  const outLow = resampleMonoTo16k(lowTone, sr);
  const outHigh = resampleMonoTo16k(highAliasTone, sr);
  assert.equal(outLow.length, 8_000);
  assert.equal(outHigh.length, 8_000);

  const rms = (arr: Float32Array) => {
    let s = 0;
    // Skip tiny edge transient
    const start = 200;
    const end = arr.length - 200;
    for (let i = start; i < end; i++) s += arr[i] * arr[i];
    return Math.sqrt(s / Math.max(1, end - start));
  };

  const lowRms = rms(outLow);
  const highRms = rms(outHigh);
  assert.ok(lowRms > 0.6, `Expected 440Hz tone preserved (rms=${lowRms})`);
  assert.ok(highRms < 0.05, `Expected 18kHz above-Nyquist alias attenuated < 0.05 (rms=${highRms})`);
});

test('parseTokensTxtVocab distinguishes CHAR_CTC vs BPE_SUBWORD_CTC, supports <pad> fallback, and blankIdOverride', () => {
  const charTokens = `<pad> 0\n<unk> 1\nس 2\nل 3\nا 4\nم 5`;
  const parsedChar = parseTokensTxtVocab(charTokens);
  assert.equal(parsedChar.vocabKind, 'CHAR_CTC');
  assert.equal(parsedChar.blankId, 0);
  assert.equal(parsedChar.unkId, 1);
  assert.equal(parsedChar.vocabSize, 6);
  assert.equal(parsedChar.charToVocabId.get('س'), 2);

  const bpeTokens = `<blk> 0\n\u2581سلام 1\n\u2581دنیا 2\n\u2581ایران 3\n\u2581همتا 4\nا 5`;
  const parsedBpe = parseTokensTxtVocab(bpeTokens, { blankIdOverride: 0 });
  assert.equal(parsedBpe.vocabKind, 'BPE_SUBWORD_CTC');
  assert.equal(parsedBpe.blankId, 0);
  assert.ok(parsedBpe.multiCharTokenCount >= 4);

  const overrideVocab = parseTokensTxtVocab(charTokens, { blankIdOverride: 5 });
  assert.equal(overrideVocab.blankId, 5);
});

test('inspectOnnxCtcModelContract accepts compatible CTC [1,80,T] model and rejects Zipformer/RNN-T & vocab mismatches', () => {
  const vocab = parseTokensTxtVocab('<blk> 0\nس 1\nل 2\nا 3\nم 4');

  const validSession: OnnxSessionLike = {
    inputNames: ['audio_signal', 'length'],
    outputNames: ['logprobs'],
    inputMetadata: {
      audio_signal: { shape: [1, 80, 'T'] },
      length: { shape: [1] },
    },
    outputMetadata: {
      logprobs: { shape: [1, 'T_out', 5] },
    },
    run: async () => ({}),
  };
  const okReport = inspectOnnxCtcModelContract(validSession, vocab);
  assert.equal(okReport.compatible, true);
  assert.equal(okReport.inputLayout, 'NCHW_MEL_80_T');
  assert.equal(okReport.outputVocabDim, 5);

  const zipformerSession: OnnxSessionLike = {
    inputNames: ['x', 'x_lens', 'cached_len_0', 'cached_avg_0'],
    outputNames: ['encoder_out'],
    run: async () => ({}),
  };
  const rnntReport = inspectOnnxCtcModelContract(zipformerSession, vocab);
  assert.equal(rnntReport.compatible, false);
  assert.ok(rnntReport.errors.some((e) => e.includes('RNN-T/Zipformer')));

  const badVocabSession: OnnxSessionLike = {
    inputNames: ['audio_signal'],
    outputNames: ['logprobs'],
    inputMetadata: { audio_signal: { shape: [1, 'T', 80] } },
    outputMetadata: { logprobs: { shape: [1, 'T_out', 128] } },
    run: async () => ({}),
  };
  const badVocabReport = inspectOnnxCtcModelContract(badVocabSession, vocab);
  assert.equal(badVocabReport.compatible, false);
  assert.equal(badVocabReport.inputLayout, 'NTC_MEL_T_80');
  assert.ok(badVocabReport.errors.some((e) => e.includes('vocab dimension')));
});

test('HamtaOnnxCtcEvidenceProvider chunks >20s audio, reports progress, and deterministically disposes all input/output tensors', async () => {
  const vocabText = '<blk> 0\nس 1\nل 2\nا 3\nم 4';
  const vocabSize = 5;
  let released = false;
  let runCalls = 0;
  let disposedOutputCount = 0;
  let totalInputsSeen = 0;
  let disposedInputCount = 0;

  const mockSession: OnnxSessionLike = {
    inputNames: ['audio_signal', 'length'],
    outputNames: ['logprobs'],
    inputMetadata: {
      audio_signal: { shape: [1, 80, 'T'] },
      length: { shape: [1] },
    },
    outputMetadata: {
      logprobs: { shape: [1, 'T_out', vocabSize] },
    },
    run: async (feeds) => {
      runCalls += 1;
      for (const tensor of Object.values(feeds)) {
        totalInputsSeen += 1;
        const origDispose = tensor.dispose.bind(tensor);
        tensor.dispose = () => {
          disposedInputCount += 1;
          origDispose();
        };
      }
      const inTensor = feeds.audio_signal;
      const framesIn = Number(inTensor.dims[2] ?? 100);
      const framesOut = Math.max(2, Math.floor(framesIn / 8));
      const data = new Float32Array(framesOut * vocabSize).fill(-6.0);
      for (let t = 0; t < framesOut; t++) {
        data[t * vocabSize + (t % vocabSize)] = -0.1;
      }
      const outTensor = new ort.Tensor('float32', data, [1, framesOut, vocabSize]);
      const origOutDispose = outTensor.dispose.bind(outTensor);
      outTensor.dispose = () => {
        disposedOutputCount += 1;
        origOutDispose();
      };
      return { logprobs: outTensor };
    },
    release: async () => {
      released = true;
    },
  };

  const provider = await HamtaOnnxCtcEvidenceProvider.create({
    modelBytes: new Uint8Array([1, 2, 3]),
    tokensText: vocabText,
    modelId: 'mock-persian-ctc',
    modelRevision: '1.0',
    sessionOverride: mockSession,
  });

  // 25 seconds of audio @ 16kHz -> forces multiple chunks with maxChunkSec=10, overlapSec=2
  const sr = 16_000;
  const longPcm = new Float32Array(sr * 25);
  for (let i = 0; i < longPcm.length; i++) {
    longPcm[i] = 0.25 * Math.sin((2 * Math.PI * 220 * i) / sr);
  }

  const progressEvents: Array<{ completedChunks: number; totalChunks: number }> = [];
  const evidence = await provider.extractCtcEvidence({
    audioSamples: longPcm,
    sampleRateHz: sr,
    maxChunkSec: 10,
    overlapSec: 2,
    onProgress: (p) => progressEvents.push(p),
  });

  assert.ok(runCalls >= 3, `Expected >= 3 chunk calls, got ${runCalls}`);
  assert.equal(progressEvents.length, runCalls);
  assert.equal(progressEvents[progressEvents.length - 1].completedChunks, runCalls);
  assert.equal(disposedInputCount, totalInputsSeen, 'Every input tensor must be disposed');
  assert.equal(disposedOutputCount, runCalls, 'Every output tensor must be disposed');
  assert.ok(evidence.logProbsPerFrame.length > 50);
  assert.ok(evidence.frameStrideSec > 0 && Number.isFinite(evidence.frameStrideSec));

  // Abort mid-flight test
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    () =>
      provider.extractCtcEvidence({
        audioSamples: longPcm,
        sampleRateHz: sr,
        abortSignal: ac.signal,
      }),
    /HAMTA_ONNX_CTC_CANCELLED/,
  );

  await provider.dispose();
  assert.equal(released, true);
});

test('parseExternalCtcEvidenceJson parses valid CTC posterior JSON and rejects malformed NaN payloads', () => {
  const validJson = JSON.stringify({
    frameStrideSec: 0.02,
    blankId: 0,
    charToVocabId: { س: 1, ل: 2 },
    logProbsPerFrame: [
      [-0.1, -5.0, -5.0],
      [-5.0, -0.1, -5.0],
    ],
    modelId: 'offline-ctc',
  });
  const parsed = parseExternalCtcEvidenceJson(validJson);
  assert.equal(parsed.logProbsPerFrame.length, 2);
  assert.equal(parsed.charToVocabId.get('س'), 1);

  assert.throws(
    () =>
      parseExternalCtcEvidenceJson(
        JSON.stringify({
          frameStrideSec: 0.02,
          blankId: 0,
          charToVocabId: { س: 1 },
          logProbsPerFrame: [[0, Number.NaN]],
        }),
      ),
    /INVALID_CTC_EVIDENCE_NAN_OR_POSINF/,
  );
});

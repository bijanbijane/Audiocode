/**
 * Real Browser FastConformer (Shenava INT8) → CTC handoff → HAMTA WORD_LEVEL.
 *
 * Uses the same inference path as Studio browser ASR (`UnifiedOnnxPersianAsrEngine`)
 * with onnxruntime-web WASM. Skips when the verified ONNX artifact is absent.
 *
 * Does NOT flip WORD_ALIGNMENT_CAPABILITY.supportsWordTimestamps.
 */

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import * as ort from 'onnxruntime-web';
import { UnifiedOnnxPersianAsrEngine } from '../ai-engine/asr/UnifiedOnnxPersianAsrEngine.ts';
import type { OrtRuntimeProvider } from '../ai-engine/asr/UnifiedOnnxPersianAsrEngine.ts';
import { FLICKS_PER_SECOND } from '../contracts/timebase.contract.ts';
import { WordDeletionService } from '../engine/word-deletion/WordDeletionService.ts';
import { planPrecisionMultiWordCut } from '../engine/word-deletion/PrecisionWordCutPlanner.ts';
import { WORD_ALIGNMENT_CAPABILITY } from '../product/WordAlignmentCapability.ts';
import { resolveSessionWordTimingCapability } from '../product/SessionWordTimingCapability.ts';
import { buildHamtaSessionStatusNotice } from '../studio/hamtaSessionHonesty.ts';
import { canAutoHandoffAsrEvidenceToHamta } from './AsrToHamtaEvidenceHandoff.ts';
import { HamtaAlignmentEngine } from './HamtaAlignmentEngine.ts';
import { decodeAudioBufferToMonoPcm } from './HamtaCtcEvidenceProvider.ts';
import { buildStudioTokensFromHamtaResult } from './HamtaStudioAdapter.ts';

const MODEL_PATH =
  process.env.SHENAVA_FC_ONNX_PATH?.trim() || '/tmp/shenava-fc-test/model.int8.onnx';
const TOKENS_PATH =
  process.env.SHENAVA_FC_TOKENS_PATH?.trim() || '/tmp/shenava-fc-test/tokens.txt';
const WAV_PATH = path.resolve('e2e/fixtures/shahab-fleurs-fa-ir-test.wav');
const REFERENCE_TRANSCRIPT = 'کشتی گیران همکار نیز به لونا ادای احترام کردند';

const artifactsPresent =
  existsSync(MODEL_PATH) && existsSync(TOKENS_PATH) && existsSync(WAV_PATH);

function parseTokensTxt(tokensText: string): string[] {
  const vocab: string[] = [];
  for (const line of tokensText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const sp = trimmed.lastIndexOf(' ');
    if (sp > 0 && /^\d+$/.test(trimmed.slice(sp + 1))) {
      const id = Number(trimmed.slice(sp + 1));
      vocab[id] = trimmed.slice(0, sp);
    } else {
      vocab.push(trimmed);
    }
  }
  for (let i = 0; i < vocab.length; i++) {
    if (vocab[i] == null) vocab[i] = `<missing_${i}>`;
  }
  return vocab;
}

function createNodeOrtWebProvider(): OrtRuntimeProvider {
  const wasmDir = path.resolve('node_modules/onnxruntime-web/dist') + '/';
  ort.env.wasm.wasmPaths = wasmDir;
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.simd = true;
  return {
    createTensor(type, data, dims) {
      return new ort.Tensor(type, data, dims) as never;
    },
    async createSession(modelBytesOrPath, executionProviders) {
      const providers = executionProviders.filter(
        (p): p is 'wasm' | 'webgpu' => p === 'wasm' || p === 'webgpu',
      );
      const bytes =
        typeof modelBytesOrPath === 'string'
          ? readFileSync(modelBytesOrPath)
          : modelBytesOrPath;
      return ort.InferenceSession.create(bytes, {
        executionProviders: providers.length > 0 ? providers : ['wasm'],
        graphOptimizationLevel: 'all',
      }) as never;
    },
  };
}

describe('Shenava FastConformer browser CTC → HAMTA (real ONNX)', { skip: !artifactsPresent }, () => {
  it('captures ASR_FRAME_LOGPROBS and produces WORD_LEVEL with sample bounds', async () => {
    assert.equal(WORD_ALIGNMENT_CAPABILITY.supportsWordTimestamps, false);

    const vocabulary = parseTokensTxt(readFileSync(TOKENS_PATH, 'utf8'));
    const modelBytes = readFileSync(MODEL_PATH);
    const pcm = decodeAudioBufferToMonoPcm(readFileSync(WAV_PATH));
    assert.equal(pcm.sampleRateHz, 16_000);
    assert.ok(pcm.samples.length > 16_000);

    const engine = new UnifiedOnnxPersianAsrEngine(createNodeOrtWebProvider(), 'FASTCONFORMER_CTC', {
      modelId: 'shenava-fastconformer-int8',
      modelVersion: '1.0',
      ctcVocabulary: vocabulary,
    });

    try {
      await engine.loadModels({
        encoderModelBytesOrPath: modelBytes,
        executionProviders: ['wasm'],
      });
      assert.equal(engine.isReady(), true);

      const decodedWords = await engine.transcribeWindow(pcm.samples);
      assert.ok(decodedWords.length >= 5, `expected decoded words, got ${decodedWords.length}`);

      const ctcEvidence = engine.consumeLastCtcEvidence();
      assert.ok(ctcEvidence, 'outcome.ctcEvidence / consumeLastCtcEvidence must be present');
      assert.equal(ctcEvidence.provenance?.source, 'ASR_FRAME_LOGPROBS');
      assert.equal(ctcEvidence.provenance?.runtime, 'BROWSER_ONNX');
      assert.ok(ctcEvidence.logProbsPerFrame.length > 10);
      assert.ok(ctcEvidence.frameStrideSec > 0);
      assert.equal(canAutoHandoffAsrEvidenceToHamta(ctcEvidence), true);

      const sessionCap = resolveSessionWordTimingCapability({
        architecture: 'FASTCONFORMER_CTC',
        runtimeTarget: 'BROWSER_WASM_CPU',
        ctcEvidence,
        windowCount: 1,
      });
      assert.equal(sessionCap.productSupportsWordTimestamps, false);
      assert.equal(sessionCap.mayProduceWordLevelThisSession, true);
      assert.equal(sessionCap.mode, 'SESSION_CTC_WORD_LEVEL_ELIGIBLE');

      const hamta = new HamtaAlignmentEngine();
      const result = hamta.submitAlignment({
        audioId: 'fleurs-shenava-real',
        audioSamples: new Float32Array(0),
        audioSampleCount: pcm.samples.length,
        audioSha256: 'real-fc-probe',
        sampleRateHz: 16_000,
        transcriptText: REFERENCE_TRANSCRIPT,
        transcriptRevisionId: 'rev-real-fc',
        transcriptLayer: 'VERBATIM',
        transcriptOrigin: 'BROWSER_LOCAL_ASR',
        asrRuntimeProvider: 'BROWSER_ONNX',
        asrModelId: 'shenava-fastconformer-int8',
        asrModelVersion: '1.0',
        ctcEvidence,
      });

      assert.equal(result.backendMode, 'CTC_VITERBI_LOGPROBS');
      assert.equal(result.effectiveGranularity, 'WORD_LEVEL');
      assert.equal(result.timingClass, 'ACOUSTIC_WORD_LEVEL');
      assert.ok(result.words.length >= 5);

      const aligned = result.words.filter(
        (w) => w.status === 'ALIGNED' && w.acousticRange !== null && w.granularity === 'WORD_LEVEL',
      );
      assert.ok(aligned.length >= 5, `expected ≥5 WORD_LEVEL aligned words, got ${aligned.length}`);

      for (const w of aligned) {
        const range = w.acousticRange!;
        assert.ok(range.endSec > range.startSec);
        assert.ok(range.endSample > range.startSample);
        assert.equal(range.startSample, Math.round(range.startSec * 16_000));
        assert.equal(range.endSample, Math.round(range.endSec * 16_000));
        assert.ok(range.startSample >= 0);
        assert.ok(range.endSample <= pcm.samples.length);
        assert.equal(range.startFlicks, Math.round(range.startSec * FLICKS_PER_SECOND));
        assert.equal(range.endFlicks, Math.round(range.endSec * FLICKS_PER_SECOND));
      }

      // Studio workflow: tokens → select/cut → soft-delete middle word → neighbor preservation → undo/redo
      const studioTokens = buildStudioTokensFromHamtaResult({
        hamtaResult: result,
        trackId: 't1',
        speakerName: 'گوینده',
      });
      assert.ok(studioTokens.every((t) => t.timingValid === true));
      assert.ok(studioTokens.every((t) => t.alignmentGranularity === 'WORD_LEVEL'));

      const notice = buildHamtaSessionStatusNotice({
        isFa: false,
        effectiveGranularity: result.effectiveGranularity,
        tokens: studioTokens,
        hadCtcEvidence: true,
        ctcSource: 'ASR_HANDOFF',
      });
      assert.match(notice, /word-level timing active/i);
      assert.match(notice, /ASR CTC handoff/i);

      const playPlan = planPrecisionMultiWordCut({
        tokens: studioTokens,
        tokenIds: [studioTokens[0]!.id],
        sampleRate: 16_000,
        totalSourceSamples: pcm.samples.length,
      });
      assert.equal(playPlan.status, 'READY');
      assert.ok(playPlan.refinedCutRange);
      assert.ok(playPlan.refinedCutRange!.endFlicks > playPlan.refinedCutRange!.startFlicks);

      const mid = studioTokens[Math.floor(studioTokens.length / 2)]!;
      const neighborLeft = studioTokens[studioTokens.indexOf(mid) - 1]!;
      const neighborRight = studioTokens[studioTokens.indexOf(mid) + 1]!;
      const leftRange = { ...neighborLeft.range };
      const rightRange = { ...neighborRight.range };

      const deletion = new WordDeletionService({
        projectId: 'p-real-fc',
        sourceAssetId: 'a-real-fc',
        sourceAudioHash: 'real-fc-probe',
        transcriptRevision: 'tr-real-fc',
        timelineRevision: 1,
      });
      deletion.createSnapshot(studioTokens);
      const deleted = deletion.deleteTokens({ tokens: studioTokens, tokenIds: [mid.id] });
      assert.equal(deleted.ok, true);
      assert.deepEqual(deletion.buildProjection(studioTokens).deletedTokenIds, [mid.id]);
      assert.equal(neighborLeft.range.startFlicks, leftRange.startFlicks);
      assert.equal(neighborLeft.range.endFlicks, leftRange.endFlicks);
      assert.equal(neighborRight.range.startFlicks, rightRange.startFlicks);
      assert.equal(neighborRight.range.endFlicks, rightRange.endFlicks);
      assert.equal(studioTokens.find((t) => t.id === mid.id)?.range.startFlicks, mid.range.startFlicks);

      const undone = deletion.undo(studioTokens);
      assert.equal(undone.ok, true);
      assert.deepEqual(deletion.buildProjection(studioTokens).deletedTokenIds, []);

      const redone = deletion.redo(studioTokens);
      assert.equal(redone.ok, true);
      assert.deepEqual(deletion.buildProjection(studioTokens).deletedTokenIds, [mid.id]);

      // Product advertisement remains conservative after a successful session WORD_LEVEL run.
      assert.equal(WORD_ALIGNMENT_CAPABILITY.supportsWordTimestamps, false);
    } finally {
      await engine.dispose();
    }
  });
});

describe('Shenava FastConformer real artifacts gate', () => {
  it('documents skip reason when ONNX is absent (no fabricated CTC)', () => {
    if (artifactsPresent) {
      assert.ok(true);
      return;
    }
    assert.equal(
      artifactsPresent,
      false,
      'Real FC test skipped: set SHENAVA_FC_ONNX_PATH / tokens or place artifacts under /tmp/shenava-fc-test/',
    );
  });
});

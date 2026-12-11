import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runStudioLocalAsrAndAlign } from './runStudioLocalAsr.ts';
import { UnifiedLocalAsrWorkflowService } from '../workflow/UnifiedLocalAsrWorkflowService.ts';
import { buildCtcEvidenceFromVerifiedAsrFrames } from '../hamta/AsrToHamtaEvidenceHandoff.ts';

test('AC-02-002: Studio ASR orchestration lives outside App and preserves provenance', async () => {
  const evidence = buildCtcEvidenceFromVerifiedAsrFrames({
    logProbsPerFrame: [Float32Array.from([-0.1, -2, -3]), Float32Array.from([-2, -0.1, -3])],
    frameStrideSec: 0.04,
    blankId: 2,
    vocabulary: ['ا', 'ب', '<blk>'],
    vocabKind: 'char',
    modelId: 'orch-model',
    modelRevision: '1',
    runtime: 'BROWSER_ONNX',
  });

  const browserAdapter = {
    runtimeTarget: 'BROWSER_WASM_CPU' as const,
    runtimeName: 'test',
    probeCapabilities: async () => ({
      runtimeTarget: 'BROWSER_WASM_CPU' as const,
      available: true,
      offlineCapable: true,
      supportsWebGpu: false,
      notes: [],
    }),
    initializeRuntime: async () => undefined,
    validateModel: async () => ({ ok: true as const, issues: [] }),
    loadModel: async () => undefined,
    transcribe: async () => ({
      contractVersion: '2.0.0',
      jobId: 'j1',
      runtimeTarget: 'BROWSER_WASM_CPU' as const,
      runtimeName: 'test',
      executionProvider: 'wasm' as const,
      modelId: 'orch-model',
      modelVersion: '1',
      modelSha256Hex: 'a'.repeat(64),
      architecture: 'FASTCONFORMER_CTC',
      normalizationVersion: '1',
      offlineVerified: true,
      sampleRateHz: 16000,
      durationSec: 1,
      processingTimeMs: 10,
      realTimeFactor: 0.1,
      dominantLanguage: 'fa' as const,
      rawText: 'اب',
      normalizedText: 'اب',
      timestampGranularity: 'WORD' as const,
      segments: [
        {
          id: 's1',
          index: 0,
          startSec: 0,
          endSec: 0.5,
          rawText: 'اب',
          normalizedText: 'اب',
          language: 'fa' as const,
          timestampGranularity: 'WORD' as const,
          words: [
            {
              word: 'اب',
              normalizedWord: 'اب',
              startSec: 0,
              endSec: 0.5,
              startSample16k: 0,
              endSample16k: 8000,
              confidence: 0.9,
            },
          ],
        },
      ],
      peakMemoryBytes: 1,
    }),
    cancel: async () => undefined,
    getHealth: async () => ({
      runtimeTarget: 'BROWSER_WASM_CPU' as const,
      runtimeReady: true,
      modelLoaded: true,
      inferenceVerified: true,
      activeModelId: 'orch-model',
      activeModelVersion: '1',
      activeJobId: null,
      lastErrorCode: null,
      timestampMs: Date.now(),
    }),
    getResourceUsage: () => ({
      runtimeTarget: 'BROWSER_WASM_CPU' as const,
      accountedMemoryBytes: 0,
      memoryHardLimitBytes: 1,
      activeWorkerCount: 0,
      activeJobCount: 0,
    }),
    dispose: async () => undefined,
    consumeLastJobCtcEvidence: () => evidence,
  };

  const service = new UnifiedLocalAsrWorkflowService({
    browserAdapter: browserAdapter as never,
  });

  let sawProvider: string | undefined;
  const result = await runStudioLocalAsrAndAlign({
    workflowService: service,
    runRequest: {
      jobId: 'j1',
      projectId: 'p1',
      trackId: 't1',
      speakerName: 'گوینده',
      sourceAssetId: 'a1',
      sourceAssetSha256: 'b'.repeat(64),
      fileName: 'x.wav',
      sampleRate: 16000,
      totalSamples: 16000,
      readSourceRange: async (start, count) => new Float32Array(count),
      preference: 'BROWSER_ONLY',
      explicitModelDescriptor: {
        modelId: 'orch-model',
        modelVersion: '1',
        architecture: 'FASTCONFORMER_CTC',
        verifiedSha256Hex: 'a'.repeat(64),
        ctcVocabulary: ['ا', 'ب', '<blk>'],
        executionProviders: ['wasm'],
      },
    },
    audioId: 'a1',
    pcm: new Float32Array(16000),
    sampleRateHz: 16000,
    hamtaWorkflow: {
      ensureTranscriptVersionForAlignment: () => ({ versionId: 'tr_raw_test1' }),
      alignTrackWithHamta: async ({ request }) => {
        sawProvider = request.asrRuntimeProvider;
        assert.equal(request.transcriptOrigin, 'BROWSER_LOCAL_ASR');
        assert.equal(request.transcriptRevisionId, 'tr_raw_test1');
        assert.ok(request.ctcEvidence);
        assert.equal(request.audioSha256, 'b'.repeat(64));
        return {
          ok: true,
          tokens: [
            {
              id: 'tok1',
              trackId: 't1',
              speakerName: 'گوینده',
              originalText: 'اب',
              normalizedText: 'اب',
              displayText: 'اب',
              range: { startFlicks: 0, endFlicks: 1 },
              confidence: 1,
              confidenceAvailable: true,
              timingValid: true,
              alignmentSource: 'ForcedAlignment',
              alignmentGranularity: 'WORD_LEVEL',
              alignmentPrecision: 'ctc_frame_aligned',
              alignmentStatus: 'ALIGNED',
              alignmentProvenance: 'ASR_AND_ALIGNMENT',
              rawPreserved: true,
            },
          ] as never,
          result: { effectiveGranularity: 'WORD_LEVEL' } as never,
        };
      },
    },
  });

  assert.equal(result.outcome.ok, true);
  assert.equal(sawProvider, 'BROWSER_ONNX');
  assert.equal(result.alignedTokens.length, 1);
  assert.equal(result.ctcEvidence?.provenance?.source, 'ASR_FRAME_LOGPROBS');
  assert.equal(result.hamta?.ok, true);
  assert.equal(result.hamta?.status, 'COMPLETED');
  assert.equal(result.transcriptRevisionId, 'tr_raw_test1');
});

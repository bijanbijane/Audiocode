/**
 * AVAPARDAZ — UNIFIED SMART AUDIO EDIT VERTICAL SLICE ORCHESTRATOR (AVP-EXECUTION-001)
 *
 * Chains Engine 01 (Shahab local CPU ASR), Engine 02 (SpeechEventEngine + EditDecisionEngine),
 * and Engine 03 (AudioRenderEngine + SmartEditPreviewRenderer) under a strict controlled
 * AudioEditJob state machine with explicit human Approval Gate, sample-exact multi-channel
 * WAV preservation, source-hash integrity enforcement, and cancellation propagation.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SampleRate } from '../contracts/timebase.contract';
import type {
  MemoryBudgetManager,
  MemoryReservation,
} from '../runtime/memory/MemoryBudgetManager';
import {
  ingestAudioBufferToCanonical16kMono,
  inspectAndDownmixChannels,
} from '../asr-core/CoreAudioIngestion';
import { resampleTo16kMono } from '../engine/resampler';
import { ShahabLocalAsrRuntime } from '../asr-core/ShahabModelManifest';
import { EditDecisionEngine } from '../ai-engine/edit-decision/EditDecisionEngine';
import { analyzeShahabOutputWithEngine02 } from '../ai-engine/edit-decision/ShahabToEngine02Adapter';
import type { EditDecisionListSnapshot } from '../ai-engine/edit-decision/EditDecisionTypes';
import { createPlanarArrayPcmSource } from '../audio-renderer/AudioSourceReader';
import type { AudioRenderConfig, AudioRenderResult, ChunkedPcmSource } from '../audio-renderer/AudioRenderTypes';
import { SmartEditPreviewRenderer } from '../audio-renderer/SmartEditPreviewRenderer';
import {
  computeRealWaveformPeaks,
  decodeNativeWavToPlanar,
  isSupportedExactSampleRate,
  snapToSupportedSampleRate,
} from './WavNativeDecoder';
import {
  createInitialAudioEditJob,
  transitionAudioEditJob,
  updateJobProgressInPlace,
  type AudioEditJob,
} from './AudioEditJobStateMachine';
import {
  isProposalLowRiskApprovable,
  summarizeEdlProposals,
  type BatchLowRiskApprovalResult,
  type PrecisionAudioRenderer,
  type ShahabAsrEngine,
  type SmartAudioEditSession,
  type SmartAudioEditStage,
  type SmartAudioEditStageTrace,
  type SmartEditAnalysisRequest,
  type SmartEditAnalysisResult,
  type SmartEditDecisionEngine,
  type SmartEditPreviewMode,
  type SmartEditPreviewResult,
  type TranscriptDocument,
} from './SmartAudioEditContracts';

export class SmartAudioEditError extends Error {
  public readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'SmartAudioEditError';
    this.code = code;
  }
}

export interface ImportedAudioContext {
  readonly filename: string;
  readonly rawBytes: Buffer;
  readonly sourceAudioId: string;
  readonly sourceAudioHash: string;
  readonly sourceSampleRate: SampleRate;
  readonly sourceChannels: number;
  readonly totalSourceSamples: number;
  readonly sourceDurationSec: number;
  readonly canonical16kMono: Float32Array;
  readonly waveformPeaks: readonly number[];
  readonly pcmSource: ChunkedPcmSource;
  dispose?(): void;
}

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('CANCELLED') || msg.includes('ABORT');
}

function extractErrorCode(err: unknown, fallback: string): string {
  if (err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string') {
    return (err as { code: string }).code;
  }
  const msg = err instanceof Error ? err.message : String(err);
  const match = /^([A-Z][A-Z0-9_]{2,})/.exec(msg);
  return match ? match[1] : fallback;
}

export class DefaultSmartEditDecisionAdapter implements SmartEditDecisionEngine {
  public async analyzeAndGenerateEdl(
    request: SmartEditAnalysisRequest,
  ): Promise<SmartEditAnalysisResult> {
    const trackId = request.trackId ?? 'track-main';
    const nowMs = request.nowMs ?? Date.now();

    const engine02 = await analyzeShahabOutputWithEngine02({
      projectId: request.projectId,
      trackId,
      sourceAudioId: request.transcript.sourceAudioId,
      sourceAudioHash: request.transcript.sourceAudioHash,
      sampleRate: snapToSupportedSampleRate(request.transcript.sampleRate),
      totalSourceSamples: request.transcript.totalSourceSamples,
      channelLayout: request.channelLayout ?? 'mono',
      pcmMono: request.pcmMonoForAcousticAnalysis,
      analysisSampleRate: request.analysisSampleRate,
      transcriptDocument: request.transcript,
      thresholdConfig: request.thresholdConfig,
      sensitivityPreset: request.sensitivityPreset,
      customFillerLexicon: request.customFillerLexicon,
      nowMs,
      signal: request.signal,
    });

    return {
      speechEvents: engine02.speechEvents,
      edl: engine02.edl,
      proposalSummary: summarizeEdlProposals(engine02.edl),
    };
  }
}

export interface ManagedSmartEditState {
  readonly job: AudioEditJob;
  readonly session: SmartAudioEditSession;
}

export class SmartAudioEditPipeline {
  private readonly asrEngine: ShahabAsrEngine;
  private readonly decisionEngine: SmartEditDecisionEngine;
  private readonly renderer: PrecisionAudioRenderer;
  private readonly memoryBudgetManager?: MemoryBudgetManager;

  constructor(deps?: {
    readonly asrEngine?: ShahabAsrEngine;
    readonly decisionEngine?: SmartEditDecisionEngine;
    readonly renderer?: PrecisionAudioRenderer;
    readonly memoryBudgetManager?: MemoryBudgetManager;
  }) {
    this.asrEngine = deps?.asrEngine ?? new ShahabLocalAsrRuntime();
    this.decisionEngine = deps?.decisionEngine ?? new DefaultSmartEditDecisionAdapter();
    this.renderer = deps?.renderer ?? new SmartEditPreviewRenderer();
    this.memoryBudgetManager = deps?.memoryBudgetManager;
  }

  /**
   * Stages 01 & 02: Validate input audio, compute SHA-256, preserve native sample rate & channels
   * for Engine 03 rendering, and generate canonical 16 kHz mono PCM for Engine 01 & Engine 02.
   */
  public importAndNormalizeAudio(params: {
    readonly audioBytes?: Buffer;
    readonly audioFilePath?: string;
    readonly filename?: string;
    readonly projectId?: string;
    readonly trackId?: string;
    readonly jobId?: string;
  }): {
    readonly job: AudioEditJob;
    readonly session: SmartAudioEditSession;
    readonly audio: ImportedAudioContext;
  } {
    const jobId = params.jobId ?? `job_${crypto.randomUUID().slice(0, 12)}`;
    let job = createInitialAudioEditJob({ jobId });
    job = transitionAudioEditJob(job, 'VALIDATING', { progress: 5 });

    const tImport = performance.now();
    let sourceReservation: MemoryReservation | undefined;
    let decodedReservation: MemoryReservation | undefined;
    let reservationsReleased = false;
    const releaseImportReservations = () => {
      if (reservationsReleased) return;
      reservationsReleased = true;
      if (sourceReservation) this.memoryBudgetManager?.release(sourceReservation);
      if (decodedReservation) this.memoryBudgetManager?.release(decodedReservation);
    };
    let rawBytes: Buffer;
    let filename = params.filename ?? 'audio.wav';
    if (params.audioBytes && params.audioBytes.byteLength > 0) {
      // Defensive copy so caller mutations to external buffer cannot silently corrupt hash checks unless explicit
      sourceReservation = this.memoryBudgetManager?.reserve({
        owner: `smart-audio-edit:${jobId}:source-input`,
        category: 'decoded-audio',
        bytes: params.audioBytes.byteLength,
        priority: 'protected',
        protectedUserData: true,
      });
      try {
        rawBytes = Buffer.from(params.audioBytes);
      } catch (error) {
        releaseImportReservations();
        throw error;
      }
    } else if (params.audioFilePath) {
      if (params.audioFilePath.includes('\0')) {
        throw new SmartAudioEditError(
          'INVALID_AUDIO_INPUT',
          'INVALID_AUDIO_INPUT: Audio file path contains invalid characters.',
        );
      }
      const resolvedPath = path.resolve(params.audioFilePath);
      let stat: fs.Stats;
      try {
        stat = fs.statSync(resolvedPath);
      } catch {
        throw new SmartAudioEditError(
          'INVALID_AUDIO_INPUT',
          'INVALID_AUDIO_INPUT: Audio file path does not exist.',
        );
      }
      if (!stat.isFile()) {
        throw new SmartAudioEditError(
          'INVALID_AUDIO_INPUT',
          'INVALID_AUDIO_INPUT: Audio path must point to a regular file.',
        );
      }
      if (stat.size > 0) {
        sourceReservation = this.memoryBudgetManager?.reserve({
          owner: `smart-audio-edit:${jobId}:source-input`,
          category: 'decoded-audio',
          bytes: stat.size,
          priority: 'protected',
          protectedUserData: true,
        });
      }
      try {
        rawBytes = fs.readFileSync(resolvedPath);
      } catch (error) {
        releaseImportReservations();
        throw error;
      }
      filename = path.basename(resolvedPath);
    } else {
      throw new SmartAudioEditError(
        'INVALID_AUDIO_INPUT',
        'INVALID_AUDIO_INPUT: Either audioBytes or audioFilePath is required.',
      );
    }

    const sourceAudioHash = crypto.createHash('sha256').update(rawBytes).digest('hex');
    const sourceAudioId = `aud_${sourceAudioHash.slice(0, 16)}`;
    const importMs = Number((performance.now() - tImport).toFixed(2));

    job = transitionAudioEditJob(job, 'PREPARING_AUDIO', {
      progress: 12,
      sourceAudioHash,
    });

    const tNorm = performance.now();
    let nativeWav: ReturnType<typeof decodeNativeWavToPlanar>;
    try {
      nativeWav = decodeNativeWavToPlanar(rawBytes, this.memoryBudgetManager);
      decodedReservation = nativeWav?.memoryReservation;
    } catch (error) {
      releaseImportReservations();
      throw error;
    }

    try {
    let canonical16kMono: Float32Array;
    let effectiveRate: SampleRate;
    let renderChannels: readonly Float32Array[];
    let waveformPeaks: readonly number[];

    if (nativeWav !== null) {
      // Zero-FFmpeg, zero-tempfile in-process canonicalization for native PCM/Float32 WAVs
      const { monoFloat32 } = inspectAndDownmixChannels(nativeWav.channels);
      canonical16kMono =
        nativeWav.rawSampleRateHz === 16000
          ? monoFloat32
          : resampleTo16kMono([monoFloat32], nativeWav.rawSampleRateHz, 16000).samples;
      if (canonical16kMono.length === 0 && monoFloat32.length > 0) {
        canonical16kMono = new Float32Array([monoFloat32[0]]);
      }

      const useNativeRate = isSupportedExactSampleRate(nativeWav.rawSampleRateHz);
      effectiveRate = useNativeRate ? nativeWav.sampleRate : 16000;
      renderChannels = useNativeRate ? nativeWav.channels : [canonical16kMono];
      waveformPeaks = computeRealWaveformPeaks(
        useNativeRate ? monoFloat32 : canonical16kMono,
        240,
      );
    } else {
      // Non-WAV containers (MP3/FLAC/OGG/M4A/WebM/AIFF) or unsupported WAV encodings -> FFmpeg canonical ingestion
      const canonical = ingestAudioBufferToCanonical16kMono({ filename, rawBytes });
      canonical16kMono = canonical.canonicalFloat32;
      effectiveRate = 16000;
      renderChannels = [canonical16kMono];
      waveformPeaks = computeRealWaveformPeaks(canonical16kMono, 240);
    }

    const totalSourceSamples = renderChannels[0].length;

    const pcmSource = createPlanarArrayPcmSource({
      sourceAudioId,
      sourceAudioHash,
      sampleRate: effectiveRate,
      channels: renderChannels,
    });
    const normMs = Number((performance.now() - tNorm).toFixed(2));

    const nowMs = Date.now();
    const stageTrace: SmartAudioEditStageTrace[] = [
      {
        stage: 'IMPORT_AUDIO',
        status: 'COMPLETED',
        durationMs: importMs,
        detail: `${filename} (${rawBytes.byteLength} B, sha256=${sourceAudioHash.slice(0, 12)})`,
      },
      {
        stage: 'LOCAL_AUDIO_NORMALIZATION',
        status: 'COMPLETED',
        durationMs: normMs,
        detail: `native=${effectiveRate}Hz/${renderChannels.length}ch (${totalSourceSamples} samples), asr16k=${canonical16kMono.length} samples (${nativeWav ? 'in-process-wav' : 'ffmpeg'})`,
      },
    ];

    const session: SmartAudioEditSession = {
      sessionId: jobId,
      projectId: params.projectId ?? `proj_${sourceAudioHash.slice(0, 10)}`,
      trackId: params.trackId ?? 'track-main',
      filename,
      sourceAudioId,
      sourceAudioHash,
      sourceSampleRate: effectiveRate,
      sourceChannels: renderChannels.length,
      totalSourceSamples,
      sourceDurationSec: Number((totalSourceSamples / effectiveRate).toFixed(3)),
      transcript: null,
      asrMetrics: null,
      speechEvents: null,
      edl: null,
      edlHistory: [],
      edlHistoryIndex: -1,
      lastRenderResult: null,
      stageTrace,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };

    return {
      job,
      session,
      audio: {
        filename,
        rawBytes,
        sourceAudioId,
        sourceAudioHash,
        sourceSampleRate: effectiveRate,
        sourceChannels: renderChannels.length,
        totalSourceSamples,
        sourceDurationSec: session.sourceDurationSec,
        canonical16kMono,
        waveformPeaks,
        pcmSource,
        dispose: releaseImportReservations,
      },
    };
    } catch (error) {
      releaseImportReservations();
      throw error;
    }
  }

  /**
   * Stages 03 & 04: Run Engine 01 (Shahab local CPU ASR) and validate token sample timecodes.
   */
  public async transcribe(params: {
    readonly job: AudioEditJob;
    readonly session: SmartAudioEditSession;
    readonly audio: ImportedAudioContext;
    readonly ownerId?: string;
    readonly languageHint?: 'fa' | 'en' | 'fa-en' | 'auto';
    readonly unloadAfterTranscribe?: boolean;
    readonly signal?: AbortSignal;
    readonly onJobUpdate?: (job: AudioEditJob) => void;
    readonly onProgress?: (progress: {
      readonly percent: number;
      readonly currentChunk: number;
      readonly totalChunks: number;
      readonly elapsedMs: number;
      readonly partialText: string;
    }) => void;
  }): Promise<ManagedSmartEditState> {
    let job = transitionAudioEditJob(params.job, 'TRANSCRIBING', { progress: 18 });
    params.onJobUpdate?.(job);

    const tAsr = performance.now();
    try {
      if (params.signal?.aborted) {
        throw new SmartAudioEditError('TRANSCRIPTION_CANCELLED', 'Transcription cancelled before start.');
      }

      const { transcript, metrics } = await this.asrEngine.transcribe({
        sourceAudioId: params.audio.sourceAudioId,
        sourceAudioHash: params.audio.sourceAudioHash,
        sourceSampleRate: params.audio.sourceSampleRate,
        totalSourceSamples: params.audio.totalSourceSamples,
        audioBytes: params.audio.rawBytes,
        canonicalPcm16kMono: params.audio.canonical16kMono,
        filename: params.audio.filename,
        ownerId: params.ownerId,
        projectId: params.session.projectId,
        languageHint: params.languageHint ?? 'fa',
        unloadAfterTranscribe: params.unloadAfterTranscribe,
        signal: params.signal,
        onProgress: (p) => {
          const mapped = 18 + Math.round((p.percent / 100) * 38);
          job = updateJobProgressInPlace(job, mapped);
          params.onJobUpdate?.(job);
          params.onProgress?.(p);
        },
      });
      const asrMs = Number((performance.now() - tAsr).toFixed(2));

      job = transitionAudioEditJob(job, 'VALIDATING_TRANSCRIPT', {
        progress: 60,
        transcriptId: transcript.transcriptVersion,
      });
      params.onJobUpdate?.(job);

      const tAlign = performance.now();
      this.validateTranscriptTimestamps(transcript, params.audio.totalSourceSamples);
      const alignMs = Number((performance.now() - tAlign).toFixed(2));

      const nextTrace: SmartAudioEditStageTrace[] = [
        ...params.session.stageTrace,
        {
          stage: 'ENGINE_01_SHAHAB_ASR',
          status: 'COMPLETED',
          durationMs: asrMs,
          detail: `${transcript.modelId} | ${transcript.tokens.length} tokens | RTF=${metrics.realTimeFactor}`,
        },
        {
          stage: 'WORD_LEVEL_TIMECODE_ALIGNMENT',
          status: 'COMPLETED',
          durationMs: alignMs,
          detail: `granularity=${transcript.timestampGranularity}, sampleRate=${transcript.sampleRate}Hz`,
        },
      ];

      return {
        job,
        session: {
          ...params.session,
          transcript,
          asrMetrics: metrics,
          stageTrace: nextTrace,
          updatedAtMs: Date.now(),
        },
      };
    } catch (err) {
      if (isAbortError(err, params.signal)) {
        job = transitionAudioEditJob(job, 'CANCELLED', {
          errorMessage: 'فرآیند تبدیل صوت به متن توسط کاربر لغو شد.',
        });
        params.onJobUpdate?.(job);
        throw new SmartAudioEditError('TRANSCRIPTION_CANCELLED', 'TRANSCRIPTION_CANCELLED');
      }
      const code = extractErrorCode(err, 'ASR_FAILED');
      const message = err instanceof Error ? err.message : String(err);
      job = transitionAudioEditJob(job, 'FAILED', { errorCode: code, errorMessage: message });
      params.onJobUpdate?.(job);
      throw new SmartAudioEditError(code, message);
    }
  }

  public validateTranscriptTimestamps(
    transcript: TranscriptDocument,
    totalSourceSamples: number,
  ): void {
    for (let i = 0; i < transcript.tokens.length; i++) {
      const tok = transcript.tokens[i];
      if (
        !Number.isInteger(tok.startSample) ||
        !Number.isInteger(tok.endSample) ||
        tok.startSample < 0 ||
        tok.endSample <= tok.startSample ||
        tok.endSample > totalSourceSamples
      ) {
        throw new SmartAudioEditError(
          'INVALID_TRANSCRIPT_TIMECODE',
          `INVALID_TRANSCRIPT_TIMECODE: Token ${tok.tokenId} [${tok.startSample}, ${tok.endSample}] out of bounds [0, ${totalSourceSamples}].`,
        );
      }
      if (i > 0 && tok.startSample < transcript.tokens[i - 1].startSample) {
        throw new SmartAudioEditError(
          'NON_MONOTONIC_TRANSCRIPT_TIMECODE',
          `NON_MONOTONIC_TRANSCRIPT_TIMECODE: Token ${tok.tokenId} starts before previous token.`,
        );
      }
    }
  }

  /**
   * Stages 05 & 06: Run Engine 02 (SpeechEventEngine + EditDecisionEngine) and enter WAITING_USER_APPROVAL.
   */
  public async analyzeAndGenerateEdl(params: {
    readonly job: AudioEditJob;
    readonly session: SmartAudioEditSession;
    readonly audio: ImportedAudioContext;
    readonly signal?: AbortSignal;
    readonly nowMs?: number;
    readonly onJobUpdate?: (job: AudioEditJob) => void;
  }): Promise<ManagedSmartEditState & { readonly analysis: SmartEditAnalysisResult }> {
    if (!params.session.transcript) {
      throw new SmartAudioEditError(
        'TRANSCRIPT_REQUIRED',
        'TRANSCRIPT_REQUIRED: Run Engine 01 Shahab ASR before Engine 02.',
      );
    }

    let job = transitionAudioEditJob(params.job, 'ANALYZING', { progress: 68 });
    params.onJobUpdate?.(job);

    const t0 = performance.now();
    try {
      if (params.signal?.aborted) {
        throw new SmartAudioEditError('ANALYSIS_CANCELLED', 'Analysis cancelled before start.');
      }

      const analysis = await this.decisionEngine.analyzeAndGenerateEdl({
        projectId: params.session.projectId,
        trackId: params.session.trackId,
        transcript: params.session.transcript,
        pcmMonoForAcousticAnalysis: params.audio.canonical16kMono,
        analysisSampleRate: 16000,
        channelLayout: params.audio.sourceChannels === 2 ? 'stereo' : 'mono',
        signal: params.signal,
        nowMs: params.nowMs,
      });
      const elapsedMs = Number((performance.now() - t0).toFixed(2));

      if (params.signal?.aborted) {
        throw new SmartAudioEditError('ANALYSIS_CANCELLED', 'Analysis cancelled during execution.');
      }

      if (analysis.edl.proposals.some((p) => p.risk.automaticApprovalEligible !== false)) {
        throw new SmartAudioEditError(
          'SAFETY_INVARIANT_VIOLATION',
          'SAFETY_INVARIANT_VIOLATION: automaticApprovalEligible must remain false.',
        );
      }

      job = transitionAudioEditJob(job, 'GENERATING_EDL', {
        progress: 78,
        editDecisionId: analysis.edl.edlId,
        edlId: analysis.edl.edlId,
      });
      params.onJobUpdate?.(job);

      job = transitionAudioEditJob(job, 'WAITING_USER_APPROVAL', {
        progress: 82,
        edlId: analysis.edl.edlId,
      });
      params.onJobUpdate?.(job);

      const nextTrace: SmartAudioEditStageTrace[] = [
        ...params.session.stageTrace,
        {
          stage: 'ENGINE_02_SMART_EDIT_DECISION',
          status: 'COMPLETED',
          durationMs: elapsedMs,
          detail: `events=${analysis.speechEvents.events.length}`,
        },
        {
          stage: 'EDL_GENERATION',
          status: 'COMPLETED',
          durationMs: 0,
          detail: `edlId=${analysis.edl.edlId}, proposals=${analysis.edl.proposals.length}, lowRisk=${analysis.proposalSummary.lowRiskCount}`,
        },
      ];

      return {
        job,
        analysis,
        session: {
          ...params.session,
          speechEvents: analysis.speechEvents,
          edl: analysis.edl,
          edlHistory: [analysis.edl],
          edlHistoryIndex: 0,
          stageTrace: nextTrace,
          updatedAtMs: Date.now(),
        },
      };
    } catch (err) {
      if (isAbortError(err, params.signal)) {
        job = transitionAudioEditJob(job, 'CANCELLED', {
          errorMessage: 'فرآیند تحلیل گفتار و تولید EDL توسط کاربر لغو شد.',
        });
        params.onJobUpdate?.(job);
        throw new SmartAudioEditError('ANALYSIS_CANCELLED', 'ANALYSIS_CANCELLED');
      }
      const code = extractErrorCode(err, 'ANALYSIS_FAILED');
      const message = err instanceof Error ? err.message : String(err);
      job = transitionAudioEditJob(job, 'FAILED', { errorCode: code, errorMessage: message });
      params.onJobUpdate?.(job);
      throw new SmartAudioEditError(code, message);
    }
  }

  /**
   * Stage 07 (Approval Gate): Explicit human review decisions on versioned EDL.
   */
  public applyUserDecision(params: {
    readonly job: AudioEditJob;
    readonly session: SmartAudioEditSession;
    readonly action:
      | 'APPROVE'
      | 'REJECT'
      | 'RETURN_TO_REVIEW'
      | 'APPROVE_ALL_LOW_RISK'
      | 'UNDO'
      | 'REDO';
    readonly proposalIds?: readonly string[];
    readonly reason?: string;
    readonly actorId?: string;
    readonly expectedEdlRevision?: number;
    readonly expectedProposalRevision?: number;
    readonly expectedSourceRevision?: string;
    readonly expectedTranscriptRevision?: string;
    readonly requestId?: string;
  }): ManagedSmartEditState & { readonly batchResult?: BatchLowRiskApprovalResult } {
    const { session } = params;
    if (!session.edl) {
      throw new SmartAudioEditError('EDL_REQUIRED', 'EDL_REQUIRED: Generate EDL before applying decisions.');
    }

    const job =
      params.job.status === 'WAITING_USER_APPROVAL'
        ? params.job
        : transitionAudioEditJob(params.job, 'WAITING_USER_APPROVAL');

    if (params.action === 'UNDO') {
      if (session.edlHistoryIndex <= 0) return { job, session };
      const nextIdx = session.edlHistoryIndex - 1;
      return {
        job,
        session: {
          ...session,
          edl: session.edlHistory[nextIdx],
          edlHistoryIndex: nextIdx,
          updatedAtMs: Date.now(),
        },
      };
    }

    if (params.action === 'REDO') {
      if (session.edlHistoryIndex >= session.edlHistory.length - 1) return { job, session };
      const nextIdx = session.edlHistoryIndex + 1;
      return {
        job,
        session: {
          ...session,
          edl: session.edlHistory[nextIdx],
          edlHistoryIndex: nextIdx,
          updatedAtMs: Date.now(),
        },
      };
    }

    let currentEdl: EditDecisionListSnapshot = session.edl;
    let batchResult: BatchLowRiskApprovalResult | undefined;

    if (params.action === 'APPROVE_ALL_LOW_RISK') {
      let skippedIds: string[] = [];
      const approvedIds: string[] = [];
      for (const p of currentEdl.proposals) {
        if (!isProposalLowRiskApprovable(p)) {
          skippedIds.push(p.proposalId);
        } else {
          approvedIds.push(p.proposalId);
        }
      }
      const batch = EditDecisionEngine.approveProposalBatch(currentEdl, approvedIds, {
          reason: params.reason ?? 'تأیید گروهی پیشنهادهای کم‌ریسک توسط کاربر',
          actorId: params.actorId ?? 'user',
          expectedEdlRevision: params.expectedEdlRevision,
          expectedSourceRevision: params.expectedSourceRevision,
          expectedTranscriptRevision: params.expectedTranscriptRevision,
      });
      if (!batch.ok) {
        batchResult = {
          ok: false,
          snapshot: currentEdl,
          approvedProposalIds: [],
          skippedProposalIds: currentEdl.proposals.map((p) => p.proposalId),
          reasonFa: batch.failure?.message ?? 'تأیید گروهی به دلیل خطای اعتبارسنجی لغو شد.',
        };
      } else {
        currentEdl = batch.snapshot;
        skippedIds = currentEdl.proposals
          .filter((p) => p.status !== 'APPROVED')
          .map((p) => p.proposalId);
      }
      if (!batchResult) {
        batchResult = {
          ok: true,
          snapshot: currentEdl,
          approvedProposalIds: [...approvedIds],
          skippedProposalIds: [...skippedIds],
          reasonFa: `${approvedIds.length} پیشنهاد کم‌ریسک با تأیید کاربر تصویب شد و ${skippedIds.length} مورد برای بررسی دستی باقی ماند.`,
        };
      }
    } else {
      const ids = params.proposalIds ?? [];
      for (const id of ids) {
        const res =
          params.action === 'APPROVE'
            ? EditDecisionEngine.approveProposal(currentEdl, id, {
                reason: params.reason ?? 'تأیید توسط کاربر',
                actorId: params.actorId ?? 'user',
              })
            : params.action === 'REJECT'
              ? EditDecisionEngine.rejectProposal(currentEdl, id, {
                  reason: params.reason ?? 'رد توسط کاربر',
                  actorId: params.actorId ?? 'user',
                })
              : EditDecisionEngine.requestReview(currentEdl, id, {
                  reason: params.reason ?? 'بازگشت به حالت بررسی توسط کاربر',
                  actorId: params.actorId ?? 'user',
                });
        if (res.ok) {
          currentEdl = res.snapshot;
        }
      }
    }

    const trimmedHistory = session.edlHistory.slice(0, session.edlHistoryIndex + 1);
    const nextHistory = [...trimmedHistory, currentEdl];
    const nextTrace: SmartAudioEditStageTrace[] = [
      ...session.stageTrace,
      {
        stage: 'USER_REVIEW_AND_APPROVAL',
        status: 'COMPLETED',
        durationMs: 0,
        detail: `action=${params.action}, edlVersion=${currentEdl.edlVersion}`,
      },
    ];

    return {
      job,
      batchResult,
      session: {
        ...session,
        edl: currentEdl,
        edlHistory: nextHistory,
        edlHistoryIndex: nextHistory.length - 1,
        stageTrace: nextTrace,
        updatedAtMs: Date.now(),
      },
    };
  }

  /**
   * Verifies both source audio hash immutability and EDL sample bounds before preview/render.
   */
  public assertSourceAndEdlIntegrity(
    edl: EditDecisionListSnapshot,
    audio: ImportedAudioContext,
  ): void {
    const liveHash = crypto.createHash('sha256').update(audio.rawBytes).digest('hex');
    if (liveHash !== edl.sourceAudioHash || audio.pcmSource.sourceAudioHash !== edl.sourceAudioHash) {
      throw new SmartAudioEditError(
        'SOURCE_AUDIO_HASH_MISMATCH',
        `SOURCE_AUDIO_HASH_MISMATCH: Source audio changed after EDL generation (expected ${edl.sourceAudioHash.slice(0, 12)}, got ${liveHash.slice(0, 12)}).`,
      );
    }

    for (const p of edl.proposals) {
      const checkRange = p.proposedRange ?? p.originalRange;
      if (!checkRange) continue;
      if (
        checkRange.startSample < 0 ||
        checkRange.endSample > audio.totalSourceSamples ||
        checkRange.endSample < checkRange.startSample
      ) {
        throw new SmartAudioEditError(
          'EDL_OUT_OF_BOUNDS',
          `EDL_OUT_OF_BOUNDS: Proposal ${p.proposalId} range [${checkRange.startSample}, ${checkRange.endSample}] exceeds source samples [0, ${audio.totalSourceSamples}].`,
        );
      }
    }
  }

  /**
   * Stage 09: Generate real playable WAV preview (ORIGINAL / EDITED / FULL).
   */
  public async generatePreview(params: {
    readonly job: AudioEditJob;
    readonly session: SmartAudioEditSession;
    readonly audio: ImportedAudioContext;
    readonly mode: SmartEditPreviewMode;
    readonly proposalId?: string;
    readonly contextPaddingMs?: number;
    readonly crossfadeMs?: number;
    readonly abortSignal?: AbortSignal;
    readonly onJobUpdate?: (job: AudioEditJob) => void;
  }): Promise<ManagedSmartEditState & { readonly preview: SmartEditPreviewResult }> {
    if (!params.session.edl) {
      throw new SmartAudioEditError('EDL_REQUIRED', 'EDL_REQUIRED: Generate EDL before previewing.');
    }
    this.assertSourceAndEdlIntegrity(params.session.edl, params.audio);

    let job = transitionAudioEditJob(params.job, 'RENDERING_PREVIEW', { progress: 86 });
    params.onJobUpdate?.(job);

    const t0 = performance.now();
    try {
      const preview = await this.renderer.generatePreview({
        mode: params.mode,
        source: params.audio.pcmSource,
        edl: params.session.edl,
        proposalId: params.proposalId,
        contextPaddingMs: params.contextPaddingMs,
        crossfadeMs: params.crossfadeMs,
        abortSignal: params.abortSignal,
      });
      const elapsedMs = Number((performance.now() - t0).toFixed(2));
      const previewArtifactId = `prev_${crypto.randomUUID().slice(0, 10)}`;

      job = transitionAudioEditJob(job, preview.ok ? 'PREVIEW_READY' : 'WAITING_USER_APPROVAL', {
        progress: preview.ok ? 90 : 82,
        previewArtifactId: preview.ok ? previewArtifactId : undefined,
      });
      params.onJobUpdate?.(job);

      const nextTrace: SmartAudioEditStageTrace[] = [
        ...params.session.stageTrace,
        {
          stage: 'PREVIEW_GENERATION',
          status: preview.ok ? 'COMPLETED' : 'FAILED',
          durationMs: elapsedMs,
          detail: `mode=${params.mode}, durationSec=${preview.durationSec}, bytes=${preview.wavBytes.byteLength}`,
        },
      ];

      return {
        job,
        preview,
        session: {
          ...params.session,
          stageTrace: nextTrace,
          updatedAtMs: Date.now(),
        },
      };
    } catch (err) {
      if (isAbortError(err, params.abortSignal)) {
        job = transitionAudioEditJob(job, 'CANCELLED', {
          errorMessage: 'تولید پیش‌نمایش توسط کاربر لغو شد.',
        });
        params.onJobUpdate?.(job);
        throw new SmartAudioEditError('PREVIEW_CANCELLED', 'PREVIEW_CANCELLED');
      }
      const code = extractErrorCode(err, 'PREVIEW_FAILED');
      const message = err instanceof Error ? err.message : String(err);
      job = transitionAudioEditJob(job, 'FAILED', { errorCode: code, errorMessage: message });
      params.onJobUpdate?.(job);
      throw new SmartAudioEditError(code, message);
    }
  }

  /**
   * Stages 08 & 10: Enforce Approval Gate + Source Hash + Bounds, render sample-exact audio,
   * validate output (VALIDATING_OUTPUT), and export WAV ONLY after validation passes.
   */
  public async renderAndExport(params: {
    readonly job: AudioEditJob;
    readonly session: SmartAudioEditSession;
    readonly audio: ImportedAudioContext;
    readonly config?: Partial<AudioRenderConfig>;
    readonly outputFilePath?: string;
    readonly requireAtLeastOneApproval?: boolean;
    readonly abortSignal?: AbortSignal;
    readonly onJobUpdate?: (job: AudioEditJob) => void;
    readonly onProgress?: (progress: {
      readonly percent: number | null;
      readonly operation: string;
    }) => void;
  }): Promise<
    ManagedSmartEditState & {
      readonly renderResult: AudioRenderResult;
      readonly exportedFilePath: string | null;
      readonly sourceHashImmutableVerified: boolean;
    }
  > {
    if (!params.session.edl) {
      throw new SmartAudioEditError('EDL_REQUIRED', 'EDL_REQUIRED: Generate EDL before rendering.');
    }

    // Approval Gate: block final render unless job passed WAITING_USER_APPROVAL / PREVIEW_READY
    if (
      params.job.status !== 'WAITING_USER_APPROVAL' &&
      params.job.status !== 'PREVIEW_READY'
    ) {
      throw new SmartAudioEditError(
        'APPROVAL_GATE_BLOCKED',
        `APPROVAL_GATE_BLOCKED: Final render requires WAITING_USER_APPROVAL or PREVIEW_READY state (current: ${params.job.status}).`,
      );
    }

    const approvedProposals = params.session.edl.proposals.filter((p) => p.status === 'APPROVED');
    if (params.requireAtLeastOneApproval && approvedProposals.length === 0) {
      throw new SmartAudioEditError(
        'APPROVAL_GATE_BLOCKED',
        'APPROVAL_GATE_BLOCKED: At least one approved proposal is required before final render.',
      );
    }

    this.assertSourceAndEdlIntegrity(params.session.edl, params.audio);

    let job = transitionAudioEditJob(params.job, 'RENDERING_FINAL', { progress: 92 });
    params.onJobUpdate?.(job);

    const t0 = performance.now();
    try {
      const renderResult = await this.renderer.renderFinalAudio({
        edl: params.session.edl,
        source: params.audio.pcmSource,
        config: params.config,
        abortSignal: params.abortSignal,
        onProgress: (p) => {
          if (typeof p.percent === 'number') {
            job = updateJobProgressInPlace(job, 92 + Math.round((p.percent / 100) * 5));
            params.onJobUpdate?.(job);
          }
          params.onProgress?.(p);
        },
      });
      const renderMs = Number((performance.now() - t0).toFixed(2));

      if (renderResult.state === 'CANCELLED' || params.abortSignal?.aborted) {
        job = transitionAudioEditJob(job, 'CANCELLED', {
          errorMessage: 'رندر نهایی توسط کاربر لغو شد.',
        });
        params.onJobUpdate?.(job);
        throw new SmartAudioEditError('RENDER_CANCELLED', 'RENDER_CANCELLED');
      }

      job = transitionAudioEditJob(job, 'VALIDATING_OUTPUT', { progress: 98 });
      params.onJobUpdate?.(job);

      if (!renderResult.ok || !renderResult.postValidation?.passed || !renderResult.output) {
        const reason = renderResult.failureReason ?? 'POST_RENDER_VALIDATION_FAILED';
        job = transitionAudioEditJob(job, 'FAILED', {
          errorCode: 'OUTPUT_VALIDATION_FAILED',
          errorMessage: reason,
        });
        params.onJobUpdate?.(job);
        throw new SmartAudioEditError('OUTPUT_VALIDATION_FAILED', reason);
      }

      // Re-hash original source bytes to prove absolute immutability
      const postHash = crypto.createHash('sha256').update(params.audio.rawBytes).digest('hex');
      const sourceHashImmutableVerified = postHash === params.session.sourceAudioHash;
      if (!sourceHashImmutableVerified) {
        job = transitionAudioEditJob(job, 'FAILED', {
          errorCode: 'SOURCE_AUDIO_MUTATED',
          errorMessage: 'Source audio hash mutated during render.',
        });
        params.onJobUpdate?.(job);
        throw new SmartAudioEditError(
          'SOURCE_AUDIO_MUTATED',
          'SOURCE_AUDIO_MUTATED: Original audio bytes changed during render.',
        );
      }

      let exportedFilePath: string | null = null;
      const tExport = performance.now();
      if (params.outputFilePath && renderResult.outputArtifact) {
        const targetDir = path.dirname(params.outputFilePath);
        fs.mkdirSync(targetDir, { recursive: true });
        const tempPath = `${params.outputFilePath}.tmp.${process.pid}.${Date.now()}`;
        const stream = renderResult.outputArtifact.openReadStream();
        const streamReader = stream.getReader();
        const fd = fs.openSync(tempPath, 'w');
        let writtenBytes = 0;
        try {
          while (true) {
            if (params.abortSignal?.aborted) {
              await streamReader.cancel('ABORTED').catch(() => {});
              throw new SmartAudioEditError('RENDER_CANCELLED', 'RENDER_CANCELLED');
            }
            const { done, value } = await streamReader.read();
            if (done) break;
            if (value && value.byteLength > 0) {
              fs.writeSync(fd, value);
              writtenBytes += value.byteLength;
            }
          }
          fs.fsyncSync(fd);
          fs.closeSync(fd);
          if (writtenBytes !== renderResult.outputArtifact.sizeBytes) {
            throw new SmartAudioEditError(
              'EXPORT_WRITE_INCOMPLETE',
              `EXPORT_WRITE_INCOMPLETE: Wrote ${writtenBytes} B of ${renderResult.outputArtifact.sizeBytes} B.`,
            );
          }
          fs.renameSync(tempPath, params.outputFilePath);
          exportedFilePath = params.outputFilePath;
        } catch (writeErr) {
          try {
            fs.closeSync(fd);
          } catch {
            // already closed
          }
          try {
            if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
          } catch {
            // best-effort temp cleanup
          }
          throw writeErr;
        } finally {
          streamReader.releaseLock();
        }
      }
      const exportMs = Number((performance.now() - tExport).toFixed(2));

      job = transitionAudioEditJob(job, 'COMPLETED', {
        progress: 100,
        outputArtifactId: renderResult.output.artifactId,
      });
      params.onJobUpdate?.(job);

      const nextTrace: SmartAudioEditStageTrace[] = [
        ...params.session.stageTrace,
        {
          stage: 'ENGINE_03_AUDIO_RENDERER',
          status: 'COMPLETED',
          durationMs: renderMs,
          detail: `state=${renderResult.state}, applied=${renderResult.appliedProposalIds.length}, outSec=${renderResult.outputDurationSec}`,
        },
        {
          stage: 'FINAL_AUDIO_EXPORT',
          status: 'COMPLETED',
          durationMs: exportMs,
          detail: exportedFilePath
            ? `written=${exportedFilePath}, sourceImmutable=${sourceHashImmutableVerified}`
            : `artifact=${renderResult.output.artifactId} (${renderResult.output.fileSizeBytes}B)`,
        },
      ];

      return {
        job,
        renderResult,
        exportedFilePath,
        sourceHashImmutableVerified,
        session: {
          ...params.session,
          lastRenderResult: renderResult,
          stageTrace: nextTrace,
          updatedAtMs: Date.now(),
        },
      };
    } catch (err) {
      if (err instanceof SmartAudioEditError) {
        if (job.status !== 'FAILED' && job.status !== 'CANCELLED') {
          const next = err.code.includes('CANCELLED') ? 'CANCELLED' : 'FAILED';
          job = transitionAudioEditJob(job, next, {
            errorCode: err.code,
            errorMessage: err.message,
          });
          params.onJobUpdate?.(job);
        }
        throw err;
      }
      if (isAbortError(err, params.abortSignal)) {
        job = transitionAudioEditJob(job, 'CANCELLED', {
          errorMessage: 'رندر نهایی توسط کاربر لغو شد.',
        });
        params.onJobUpdate?.(job);
        throw new SmartAudioEditError('RENDER_CANCELLED', 'RENDER_CANCELLED');
      }
      const code = extractErrorCode(err, 'RENDER_FAILED');
      const message = err instanceof Error ? err.message : String(err);
      job = transitionAudioEditJob(job, 'FAILED', { errorCode: code, errorMessage: message });
      params.onJobUpdate?.(job);
      throw new SmartAudioEditError(code, message);
    }
  }

  public unloadAsrModel(): { readonly unloaded: boolean; readonly rssMb: number } {
    return this.asrEngine.unload();
  }
}

export function getCompletedStages(session: SmartAudioEditSession): readonly SmartAudioEditStage[] {
  return Array.from(
    new Set(session.stageTrace.filter((t) => t.status === 'COMPLETED').map((t) => t.stage)),
  );
}

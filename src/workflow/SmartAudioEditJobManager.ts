/**
 * AVAPARDAZ — SMART AUDIO EDIT JOB MANAGER & RESOURCE CONTROLLER (AVP-EXECUTION-001 + PHASE 1A)
 *
 * Manages owner-isolated Smart Audio Edit jobs with strict security & resource budgets:
 * - Strict ownerId binding & anti-IDOR ownership verification on every job operation
 * - Cryptographically unguessable 128-bit Job IDs (`job_<32-hex>`)
 * - Per-owner job quota, per-owner concurrency ceiling, global ASR/Render ceilings
 * - Byte-budgeted retention (`maxTotalRetainedBytes`) & TTL expiration with automatic cleanup
 * - External AbortSignal & timeout propagation to stop in-flight work on disconnect/cancel
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AudioRenderConfig, AudioRenderResult } from '../audio-renderer/AudioRenderTypes';
import { getSharedMemoryBudgetManager } from '../runtime/memory/MemoryBudgetManager';
import type { AudioEditJob } from './AudioEditJobStateMachine';
import { transitionAudioEditJob } from './AudioEditJobStateMachine';
import type {
  BatchLowRiskApprovalResult,
  SmartAudioEditSession,
  SmartEditPreviewMode,
  SmartEditPreviewResult,
} from './SmartAudioEditContracts';
import {
  SmartAudioEditError,
  SmartAudioEditPipeline,
  type ImportedAudioContext,
} from './SmartAudioEditPipeline';

export const SMART_EDIT_RESOURCE_LIMITS = Object.freeze({
  defaultWorkerConcurrency: 1,
  maxSimultaneousAsrJobs: 1,
  maxSimultaneousRenderJobs: 1,
  maxConcurrentActiveJobsPerOwner: 1,
  maxJobsPerOwner: 4,
  chunkSizeSamples: 32768,
  maxRetainedJobs: 8,
  maxTotalRetainedBytes: 256 * 1024 * 1024, // 256 MiB total retained audio budget
  jobTtlMs: 30 * 60 * 1000, // 30 minutes idle TTL
});

export interface SmartAudioEditJobManagerLimits {
  readonly maxSimultaneousAsrJobs?: number;
  readonly maxSimultaneousRenderJobs?: number;
  readonly maxConcurrentActiveJobsPerOwner?: number;
  readonly maxJobsPerOwner?: number;
  readonly maxRetainedJobs?: number;
  readonly maxTotalRetainedBytes?: number;
  readonly jobTtlMs?: number;
  /** When true (e.g., HTTP API / Hosted mode), omitting ownerId fails closed with JOB_ACCESS_DENIED. */
  readonly requireExplicitOwnerId?: boolean;
}

interface ManagedJobEntry {
  readonly ownerId: string;
  generation: number;
  job: AudioEditJob;
  session: SmartAudioEditSession;
  audio: ImportedAudioContext | null;
  activeAbort: AbortController | null;
  lastPreviewWav: Uint8Array | null;
  lastPreviewMode: SmartEditPreviewMode | null;
  lastOutputFilePath: string | null;
  lastOutputTempDir: string | null;
  lastOutputMeta: AudioRenderResult['output'];
  lastValidationSummary: {
    readonly prePassed: boolean;
    readonly postPassed: boolean;
    readonly verifiedOutputSamples: number | null;
    readonly verifiedDurationSec: number | null;
    readonly verifiedOutputHash: string | null;
  } | null;
  tempArtifactPaths: string[];
  lastAccessedAtMs: number;
}

export interface JobSnapshotResponse {
  readonly job: AudioEditJob;
  readonly filename: string;
  readonly sourceSampleRate: number;
  readonly sourceChannels: number;
  readonly totalSourceSamples: number;
  readonly sourceDurationSec: number;
  readonly waveformPeaks: readonly number[];
  readonly transcript: SmartAudioEditSession['transcript'];
  readonly asrMetrics: SmartAudioEditSession['asrMetrics'];
  readonly edl: SmartAudioEditSession['edl'];
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly hasPreviewWav: boolean;
  readonly hasOutputWav: boolean;
  readonly lastOutputMeta: AudioRenderResult['output'];
  readonly lastValidationSummary: ManagedJobEntry['lastValidationSummary'];
  readonly stageTrace: SmartAudioEditSession['stageTrace'];
}

function estimateEntryRetainedBytes(entry: ManagedJobEntry): number {
  let total = 0;
  if (entry.audio) {
    total += entry.audio.rawBytes?.byteLength ?? 0;
    total += entry.audio.canonical16kMono?.byteLength ?? 0;
    // Account for decoded planar channels + mono downmix if retained
    total += entry.audio.totalSourceSamples * 4 * (entry.audio.sourceChannels + 1);
  }
  total += entry.lastPreviewWav?.byteLength ?? 0;
  return total;
}

export class SmartAudioEditJobManager {
  public readonly pipeline: SmartAudioEditPipeline;
  private readonly jobs = new Map<string, ManagedJobEntry>();
  private readonly limits: Required<SmartAudioEditJobManagerLimits>;
  private activeAsrCount = 0;
  private activeRenderCount = 0;

  constructor(pipeline?: SmartAudioEditPipeline, limits?: SmartAudioEditJobManagerLimits) {
    this.pipeline =
      pipeline ??
      new SmartAudioEditPipeline({ memoryBudgetManager: getSharedMemoryBudgetManager() });
    this.limits = {
      maxSimultaneousAsrJobs: Math.max(
        1,
        limits?.maxSimultaneousAsrJobs ?? SMART_EDIT_RESOURCE_LIMITS.maxSimultaneousAsrJobs,
      ),
      maxSimultaneousRenderJobs: Math.max(
        1,
        limits?.maxSimultaneousRenderJobs ?? SMART_EDIT_RESOURCE_LIMITS.maxSimultaneousRenderJobs,
      ),
      maxConcurrentActiveJobsPerOwner: Math.max(
        1,
        limits?.maxConcurrentActiveJobsPerOwner ??
          SMART_EDIT_RESOURCE_LIMITS.maxConcurrentActiveJobsPerOwner,
      ),
      maxJobsPerOwner: Math.max(
        1,
        limits?.maxJobsPerOwner ?? SMART_EDIT_RESOURCE_LIMITS.maxJobsPerOwner,
      ),
      maxRetainedJobs: Math.max(
        1,
        limits?.maxRetainedJobs ?? SMART_EDIT_RESOURCE_LIMITS.maxRetainedJobs,
      ),
      maxTotalRetainedBytes: Math.max(
        1024 * 1024,
        limits?.maxTotalRetainedBytes ?? SMART_EDIT_RESOURCE_LIMITS.maxTotalRetainedBytes,
      ),
      jobTtlMs: Math.max(1_000, limits?.jobTtlMs ?? SMART_EDIT_RESOURCE_LIMITS.jobTtlMs),
      requireExplicitOwnerId: Boolean(limits?.requireExplicitOwnerId),
    };
  }

  public getTotalRetainedBytes(ownerId?: string): number {
    let sum = 0;
    for (const entry of this.jobs.values()) {
      if (ownerId !== undefined && entry.ownerId !== ownerId) continue;
      sum += estimateEntryRetainedBytes(entry);
    }
    return sum;
  }

  public getResourceStatus(ownerId?: string) {
    this.sweepExpiredJobs();
    if (ownerId !== undefined) {
      let ownedJobs = 0;
      let ownedActive = 0;
      for (const entry of this.jobs.values()) {
        if (entry.ownerId === ownerId) {
          ownedJobs++;
          if (entry.activeAbort !== null) ownedActive++;
        }
      }
      return {
        maxJobsPerOwner: this.limits.maxJobsPerOwner,
        maxConcurrentActiveJobsPerOwner: this.limits.maxConcurrentActiveJobsPerOwner,
        trackedJobs: ownedJobs,
        activeJobs: ownedActive,
        retainedBytes: this.getTotalRetainedBytes(ownerId),
      };
    }
    return {
      ...SMART_EDIT_RESOURCE_LIMITS,
      ...this.limits,
      activeAsrJobs: this.activeAsrCount,
      activeRenderJobs: this.activeRenderCount,
      trackedJobs: this.jobs.size,
      retainedBytes: this.getTotalRetainedBytes(),
      processRssMb: Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(2)),
    };
  }

  public createJobFromAudio(params: {
    readonly ownerId?: string;
    readonly audioBytes?: Buffer;
    readonly audioFilePath?: string;
    readonly filename?: string;
    readonly projectId?: string;
    readonly jobId?: string;
  }): JobSnapshotResponse {
    const trimmedOwner = typeof params.ownerId === 'string' ? params.ownerId.trim() : '';
    if (this.limits.requireExplicitOwnerId && !trimmedOwner) {
      throw new SmartAudioEditError('JOB_ACCESS_DENIED', 'هویت مالک Job الزامی است.');
    }
    const ownerId = trimmedOwner || 'local-internal';
    this.sweepExpiredJobs();

    const jobId = params.jobId ?? `job_${crypto.randomBytes(16).toString('hex')}`;
    if (this.jobs.has(jobId)) {
      throw new SmartAudioEditError('JOB_ID_CONFLICT', `Job ${jobId} already exists.`);
    }

    const { job, session, audio } = this.pipeline.importAndNormalizeAudio({
      ...params,
      jobId,
    });
    try {
    const entry: ManagedJobEntry = {
      ownerId,
      generation: 1,
      job,
      session,
      audio,
      activeAbort: null,
      lastPreviewWav: null,
      lastPreviewMode: null,
      lastOutputFilePath: null,
      lastOutputTempDir: null,
      lastOutputMeta: null,
      lastValidationSummary: null,
      tempArtifactPaths: [],
      lastAccessedAtMs: Date.now(),
    };

    const incomingBytes = estimateEntryRetainedBytes(entry);
    if (!Number.isFinite(incomingBytes) || incomingBytes > this.limits.maxTotalRetainedBytes) {
      throw new SmartAudioEditError(
        'JOB_RETAINED_BYTE_BUDGET_EXCEEDED',
        `Job requires ${incomingBytes} retained bytes; configured limit is ${this.limits.maxTotalRetainedBytes}.`,
      );
    }

    // Fail fast when this owner has no evictable slot; do not evict unrelated owners first.
    const ownerJobsBeforeAdmission = Array.from(this.jobs.entries()).filter(([, existing]) => existing.ownerId === ownerId);
    if (
      ownerJobsBeforeAdmission.length >= this.limits.maxJobsPerOwner &&
      !ownerJobsBeforeAdmission.some(([, existing]) => !existing.activeAbort)
    ) {
      throw new SmartAudioEditError(
        'OWNER_JOB_QUOTA_EXCEEDED',
        `حداکثر تعداد Job فعال برای این کاربر (${this.limits.maxJobsPerOwner}) تکمیل شده است.`,
      );
    }

    // Reserve room for the incoming entry before inserting it. Active jobs are never evicted.
    this.evictIdleJobsIfNeeded(undefined, incomingBytes, 1);
    if (this.jobs.size + 1 > this.limits.maxRetainedJobs) {
      throw new SmartAudioEditError(
        'JOB_RETAINED_COUNT_EXCEEDED',
        `No idle job can be evicted to satisfy the ${this.limits.maxRetainedJobs}-job retention limit.`,
      );
    }
    if (this.getTotalRetainedBytes() + incomingBytes > this.limits.maxTotalRetainedBytes) {
      throw new SmartAudioEditError(
        'JOB_RETAINED_BYTE_BUDGET_EXCEEDED',
        'No idle job can be evicted to satisfy the retained-audio byte budget.',
      );
    }

    // Enforce the per-owner quota only after global admission succeeds, avoiding needless eviction.
    const ownerJobs = Array.from(this.jobs.entries()).filter(([, existing]) => existing.ownerId === ownerId);
    if (ownerJobs.length >= this.limits.maxJobsPerOwner) {
      const oldestIdleOwned = ownerJobs
        .filter(([, existing]) => !existing.activeAbort)
        .sort((a, b) => a[1].lastAccessedAtMs - b[1].lastAccessedAtMs)[0];
      if (oldestIdleOwned) {
        this.disposeEntryInternal(oldestIdleOwned[0]);
      } else {
        throw new SmartAudioEditError(
          'OWNER_JOB_QUOTA_EXCEEDED',
          `حداکثر تعداد Job فعال برای این کاربر (${this.limits.maxJobsPerOwner}) تکمیل شده است.`,
        );
      }
    }

    this.jobs.set(job.jobId, entry);
    return this.toSnapshot(entry);
    } catch (error) {
      audio.dispose?.();
      throw error;
    }
  }

  public async runTranscribeAndAnalyze(
    jobId: string,
    options?: {
      readonly ownerId?: string;
      readonly languageHint?: 'fa' | 'en' | 'fa-en' | 'auto';
      readonly signal?: AbortSignal;
      readonly timeoutMs?: number;
    },
  ): Promise<JobSnapshotResponse> {
    this.sweepExpiredJobs();
    const entry = this.requireEntry(jobId, options?.ownerId);
    if (!entry.audio) {
      throw new SmartAudioEditError('AUDIO_BUFFER_DISPOSED', 'Audio buffer has already been released.');
    }
    this.assertOwnerConcurrencyAvailable(entry.ownerId);
    if (this.activeAsrCount >= this.limits.maxSimultaneousAsrJobs) {
      throw new SmartAudioEditError(
        'ASR_CONCURRENCY_LIMIT',
        `ASR_CONCURRENCY_LIMIT: Maximum simultaneous ASR jobs (${this.limits.maxSimultaneousAsrJobs}) already active.`,
      );
    }

    const { controller, cleanup } = this.linkAbortController(options?.signal, options?.timeoutMs);
    entry.activeAbort = controller;
    const operationGeneration = entry.generation;
    entry.lastAccessedAtMs = Date.now();
    this.activeAsrCount++;

    try {
      const afterAsr = await this.pipeline.transcribe({
        job: entry.job,
        session: entry.session,
        audio: entry.audio,
        ownerId: entry.ownerId,
        languageHint: options?.languageHint ?? 'fa',
        signal: controller.signal,
        onJobUpdate: (updated) => {
          if (
            entry.generation === operationGeneration &&
            entry.job.status !== 'COMPLETED' &&
            entry.job.status !== 'FAILED' &&
            entry.job.status !== 'CANCELLED'
          ) {
            entry.job = updated;
          }
        },
      });
      entry.job = afterAsr.job;
      entry.session = afterAsr.session;

      if (controller.signal.aborted) {
        throw new SmartAudioEditError('TRANSCRIPTION_CANCELLED', 'عملیات رونویسی لغو شد.');
      }

      const afterAnalysis = await this.pipeline.analyzeAndGenerateEdl({
        job: entry.job,
        session: entry.session,
        audio: entry.audio,
        signal: controller.signal,
        onJobUpdate: (updated) => {
          entry.job = updated;
        },
      });
      entry.job = afterAnalysis.job;
      entry.session = afterAnalysis.session;
      entry.lastAccessedAtMs = Date.now();
      return this.toSnapshot(entry);
    } finally {
      cleanup();
      this.activeAsrCount = Math.max(0, this.activeAsrCount - 1);
      entry.activeAbort = null;
    }
  }

  public applyDecision(
    jobId: string,
    params: {
      readonly ownerId?: string;
      readonly action:
        | 'APPROVE'
        | 'REJECT'
        | 'RETURN_TO_REVIEW'
        | 'APPROVE_ALL_LOW_RISK'
        | 'UNDO'
        | 'REDO';
      readonly proposalIds?: readonly string[];
      readonly reason?: string;
      readonly expectedEdlRevision?: number;
      readonly expectedProposalRevision?: number;
      readonly expectedSourceRevision?: string;
      readonly expectedTranscriptRevision?: string;
      readonly requestId?: string;
    },
  ): { readonly snapshot: JobSnapshotResponse; readonly batchResult?: BatchLowRiskApprovalResult } {
    this.sweepExpiredJobs();
    const entry = this.requireEntry(jobId, params.ownerId);
    const res = this.pipeline.applyUserDecision({
      job: entry.job,
      session: entry.session,
      action: params.action,
      proposalIds: params.proposalIds,
      reason: params.reason,
      expectedEdlRevision: params.expectedEdlRevision,
      expectedProposalRevision: params.expectedProposalRevision,
      expectedSourceRevision: params.expectedSourceRevision,
      expectedTranscriptRevision: params.expectedTranscriptRevision,
      requestId: params.requestId,
    });
    entry.job = res.job;
    entry.session = res.session;
    entry.lastAccessedAtMs = Date.now();
    return { snapshot: this.toSnapshot(entry), batchResult: res.batchResult };
  }

  public async generatePreview(
    jobId: string,
    params: {
      readonly ownerId?: string;
      readonly mode: SmartEditPreviewMode;
      readonly proposalId?: string;
      readonly contextPaddingMs?: number;
      readonly crossfadeMs?: number;
      readonly signal?: AbortSignal;
      readonly timeoutMs?: number;
    },
  ): Promise<{ readonly snapshot: JobSnapshotResponse; readonly preview: SmartEditPreviewResult }> {
    this.sweepExpiredJobs();
    const entry = this.requireEntry(jobId, params.ownerId);
    if (!entry.audio) {
      throw new SmartAudioEditError('AUDIO_BUFFER_DISPOSED', 'Audio buffer has been disposed.');
    }
    this.assertOwnerConcurrencyAvailable(entry.ownerId);

    const { controller, cleanup } = this.linkAbortController(params.signal, params.timeoutMs);
    entry.activeAbort = controller;
    const operationGeneration = entry.generation;
    entry.lastAccessedAtMs = Date.now();
    try {
      const res = await this.pipeline.generatePreview({
        job: entry.job,
        session: entry.session,
        audio: entry.audio,
        mode: params.mode,
        proposalId: params.proposalId,
        contextPaddingMs: params.contextPaddingMs,
        crossfadeMs: params.crossfadeMs,
        abortSignal: controller.signal,
        onJobUpdate: (updated) => {
          if (
            entry.generation === operationGeneration &&
            entry.job.status !== 'COMPLETED' &&
            entry.job.status !== 'FAILED' &&
            entry.job.status !== 'CANCELLED'
          ) {
            entry.job = updated;
          }
        },
      });
      entry.job = res.job;
      entry.session = res.session;
      entry.lastPreviewWav = res.preview.ok ? res.preview.wavBytes : null;
      entry.lastPreviewMode = res.preview.ok ? params.mode : null;
      entry.lastAccessedAtMs = Date.now();
      this.evictIdleJobsIfNeeded(jobId);
      if (this.getTotalRetainedBytes() > this.limits.maxTotalRetainedBytes) {
        entry.lastPreviewWav = null;
        entry.lastPreviewMode = null;
        this.evictIdleJobsIfNeeded(jobId);
      }
      return { snapshot: this.toSnapshot(entry), preview: res.preview };
    } finally {
      cleanup();
      entry.activeAbort = null;
    }
  }

  public async renderFinal(
    jobId: string,
    params?: {
      readonly ownerId?: string;
      readonly config?: Partial<AudioRenderConfig>;
      readonly outputFilePath?: string;
      readonly releaseSourceAfterRender?: boolean;
      readonly signal?: AbortSignal;
      readonly timeoutMs?: number;
    },
  ): Promise<{
    readonly snapshot: JobSnapshotResponse;
    readonly renderResult: AudioRenderResult;
    /** @deprecated Export is file-backed; use the authenticated /export route. */
    readonly wavBytes: Uint8Array;
  }> {
    this.sweepExpiredJobs();
    const entry = this.requireEntry(jobId, params?.ownerId);
    if (!entry.audio) {
      throw new SmartAudioEditError('AUDIO_BUFFER_DISPOSED', 'Audio buffer has been disposed.');
    }
    this.assertOwnerConcurrencyAvailable(entry.ownerId);
    if (this.activeRenderCount >= this.limits.maxSimultaneousRenderJobs) {
      throw new SmartAudioEditError(
        'RENDER_CONCURRENCY_LIMIT',
        `RENDER_CONCURRENCY_LIMIT: Maximum simultaneous Render jobs (${this.limits.maxSimultaneousRenderJobs}) already active.`,
      );
    }

    const { controller, cleanup } = this.linkAbortController(params?.signal, params?.timeoutMs);
    entry.activeAbort = controller;
    const operationGeneration = entry.generation;
    entry.lastAccessedAtMs = Date.now();
    this.activeRenderCount++;
    let managedOutputDir: string | null = null;

    try {
      let outputFilePath = params?.outputFilePath;
      if (!outputFilePath) {
        managedOutputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avapardaz-smart-edit-'));
        fs.chmodSync(managedOutputDir, 0o700);
        outputFilePath = path.join(managedOutputDir, 'output.wav');
      }

      const res = await this.pipeline.renderAndExport({
        job: entry.job,
        session: entry.session,
        audio: entry.audio,
        config: {
          chunkSizeSamples: SMART_EDIT_RESOURCE_LIMITS.chunkSizeSamples,
          ...params?.config,
        },
        outputFilePath,
        abortSignal: controller.signal,
        onJobUpdate: (updated) => {
          if (
            entry.generation === operationGeneration &&
            entry.job.status !== 'COMPLETED' &&
            entry.job.status !== 'FAILED' &&
            entry.job.status !== 'CANCELLED'
          ) {
            entry.job = updated;
          }
        },
      });

      try {
        if (!res.exportedFilePath || !fs.existsSync(res.exportedFilePath)) {
          throw new SmartAudioEditError('RENDER_OUTPUT_NOT_PERSISTED', 'Final WAV was not persisted to disk.');
        }
        const outputStat = fs.statSync(res.exportedFilePath);
        if (!outputStat.isFile() || outputStat.size <= 0) {
          throw new SmartAudioEditError('RENDER_OUTPUT_INVALID', 'Persisted final WAV is empty or not a regular file.');
        }
        if (res.renderResult.outputArtifact && outputStat.size !== res.renderResult.outputArtifact.sizeBytes) {
          throw new SmartAudioEditError(
            'RENDER_OUTPUT_SIZE_MISMATCH',
            `Persisted WAV size ${outputStat.size} B does not match artifact size ${res.renderResult.outputArtifact.sizeBytes} B.`,
          );
        }

      } finally {
        await res.renderResult.outputArtifact?.dispose();
      }

      // Publish new job/output metadata only after persistence and artifact disposal succeed.
      if (entry.lastOutputTempDir) {
        const previousDir = entry.lastOutputTempDir;
        entry.tempArtifactPaths = entry.tempArtifactPaths.filter((candidate) => candidate !== previousDir);
        fs.rmSync(previousDir, { recursive: true, force: true });
      }
      entry.job = res.job;
      entry.session = res.session;
      entry.lastOutputMeta = res.renderResult.output;
      entry.lastValidationSummary = {
        prePassed: res.renderResult.preValidation.passed,
        postPassed: Boolean(res.renderResult.postValidation?.passed),
        verifiedOutputSamples: res.renderResult.postValidation?.verifiedOutputSamples ?? null,
        verifiedDurationSec: res.renderResult.postValidation?.verifiedDurationSec ?? null,
        verifiedOutputHash: res.renderResult.postValidation?.verifiedOutputHash ?? null,
      };
      entry.lastOutputFilePath = res.exportedFilePath;
      entry.lastOutputTempDir = managedOutputDir;
      if (managedOutputDir) {
        entry.tempArtifactPaths.push(managedOutputDir);
        managedOutputDir = null; // ownership transferred to the job lifecycle
      }

      if (params?.releaseSourceAfterRender) {
        entry.audio?.dispose?.();
        entry.audio = null;
      }

      entry.lastAccessedAtMs = Date.now();
      this.evictIdleJobsIfNeeded(jobId);
      return {
        snapshot: this.toSnapshot(entry),
        renderResult: res.renderResult,
        // Do not materialize the full rendered WAV in RAM; export is streamed from the private file.
        wavBytes: new Uint8Array(0),
      };
    } catch (err) {
      if (managedOutputDir) {
        try { fs.rmSync(managedOutputDir, { recursive: true, force: true }); } catch { /* best-effort cleanup */ }
      }
      throw err;
    } finally {
      cleanup();
      this.activeRenderCount = Math.max(0, this.activeRenderCount - 1);
      entry.activeAbort = null;
    }
  }

  public cancelJob(jobId: string, ownerId?: string): JobSnapshotResponse {
    this.sweepExpiredJobs();
    const entry = this.requireEntry(jobId, ownerId);
    if (entry.job.status === 'CANCELLED' || entry.job.status === 'COMPLETED' || entry.job.status === 'FAILED') {
      entry.lastAccessedAtMs = Date.now();
      return this.toSnapshot(entry);
    }
    entry.generation += 1;
    if (entry.activeAbort) {
      entry.activeAbort.abort();
    }
    entry.job = transitionAudioEditJob(entry.job, 'CANCELLED', {
      errorCode: 'USER_CANCELLATION',
      errorMessage: 'عملیات توسط کاربر لغو شد.',
    });
    entry.lastAccessedAtMs = Date.now();
    return this.toSnapshot(entry);
  }

  public getJobSnapshot(jobId: string, ownerId?: string): JobSnapshotResponse | null {
    this.sweepExpiredJobs();
    if (this.limits.requireExplicitOwnerId && (!ownerId || ownerId.trim().length === 0)) {
      throw new SmartAudioEditError('JOB_ACCESS_DENIED', 'دسترسی بدون هویت مالک مجاز نیست.');
    }
    const entry = this.jobs.get(jobId);
    if (!entry) return null;
    if (ownerId !== undefined && entry.ownerId !== ownerId) {
      throw new SmartAudioEditError('JOB_ACCESS_DENIED', 'دسترسی به این Job مجاز نیست.');
    }
    entry.lastAccessedAtMs = Date.now();
    return this.toSnapshot(entry);
  }

  public listJobs(ownerId?: string, projectId?: string): readonly AudioEditJob[] {
    this.sweepExpiredJobs();
    if (this.limits.requireExplicitOwnerId && (!ownerId || ownerId.trim().length === 0)) {
      throw new SmartAudioEditError('JOB_ACCESS_DENIED', 'فهرست Jobها بدون هویت مالک مجاز نیست.');
    }
    const list: AudioEditJob[] = [];
    for (const entry of this.jobs.values()) {
      if (ownerId !== undefined && entry.ownerId !== ownerId) continue;
      if (projectId !== undefined && entry.session.projectId !== projectId) continue;
      list.push(entry.job);
    }
    return list;
  }

  public getLastPreviewWav(jobId: string, ownerId?: string): Uint8Array | null {
    this.sweepExpiredJobs();
    if (this.limits.requireExplicitOwnerId && (!ownerId || ownerId.trim().length === 0)) {
      throw new SmartAudioEditError('JOB_ACCESS_DENIED', 'دسترسی بدون هویت مالک مجاز نیست.');
    }
    const entry = this.jobs.get(jobId);
    if (!entry) return null;
    if (ownerId !== undefined && entry.ownerId !== ownerId) {
      throw new SmartAudioEditError('JOB_ACCESS_DENIED', 'دسترسی به خروجی این Job مجاز نیست.');
    }
    entry.lastAccessedAtMs = Date.now();
    return entry.lastPreviewWav;
  }

  public getLastOutputFilePath(jobId: string, ownerId?: string): string | null {
    this.sweepExpiredJobs();
    if (this.limits.requireExplicitOwnerId && (!ownerId || ownerId.trim().length === 0)) {
      throw new SmartAudioEditError('JOB_ACCESS_DENIED', 'دسترسی بدون هویت مالک مجاز نیست.');
    }
    const entry = this.jobs.get(jobId);
    if (!entry) return null;
    if (ownerId !== undefined && entry.ownerId !== ownerId) {
      throw new SmartAudioEditError('JOB_ACCESS_DENIED', 'دسترسی به خروجی این Job مجاز نیست.');
    }
    entry.lastAccessedAtMs = Date.now();
    if (!entry.lastOutputFilePath || !fs.existsSync(entry.lastOutputFilePath)) return null;
    return entry.lastOutputFilePath;
  }

  /** Compatibility-only accessor. Large exports remain file-backed and are never loaded into RAM. */
  public getLastOutputWav(jobId: string, ownerId?: string): Uint8Array | null {
    const filePath = this.getLastOutputFilePath(jobId, ownerId);
    if (!filePath) return null;
    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile() || stat.size <= 0 || stat.size > 8 * 1024 * 1024) return null;
      return fs.readFileSync(filePath);
    } catch {
      return null;
    }
  }

  public disposeJob(jobId: string, ownerId?: string): boolean {
    if (this.limits.requireExplicitOwnerId && (!ownerId || ownerId.trim().length === 0)) {
      throw new SmartAudioEditError('JOB_ACCESS_DENIED', 'حذف Job بدون هویت مالک مجاز نیست.');
    }
    const entry = this.jobs.get(jobId);
    if (!entry) return false;
    if (ownerId !== undefined && entry.ownerId !== ownerId) {
      throw new SmartAudioEditError('JOB_ACCESS_DENIED', 'حذف Job متعلق به کاربر دیگر مجاز نیست.');
    }
    return this.disposeEntryInternal(jobId);
  }

  public disposeAll(): void {
    for (const jobId of Array.from(this.jobs.keys())) {
      this.disposeEntryInternal(jobId);
    }
  }

  private disposeEntryInternal(jobId: string): boolean {
    const entry = this.jobs.get(jobId);
    if (!entry) return false;
    entry.activeAbort?.abort();
    entry.audio?.dispose?.();
    entry.audio = null;
    entry.lastPreviewWav = null;
    entry.lastOutputFilePath = null;
    entry.lastOutputTempDir = null;
    for (const tempPath of entry.tempArtifactPaths) {
      try {
        fs.rmSync(tempPath, { recursive: true, force: true });
      } catch {
        // ignore cleanup error
      }
    }
    entry.tempArtifactPaths.length = 0;
    return this.jobs.delete(jobId);
  }

  private assertOwnerConcurrencyAvailable(ownerId: string): void {
    let activeForOwner = 0;
    for (const entry of this.jobs.values()) {
      if (entry.ownerId === ownerId && entry.activeAbort !== null) {
        activeForOwner++;
      }
    }
    if (activeForOwner >= this.limits.maxConcurrentActiveJobsPerOwner) {
      throw new SmartAudioEditError(
        'OWNER_CONCURRENCY_LIMIT_EXCEEDED',
        `سقف عملیات هم‌زمان برای این کاربر (${this.limits.maxConcurrentActiveJobsPerOwner}) تکمیل شده است.`,
      );
    }
  }

  private linkAbortController(
    externalSignal?: AbortSignal,
    timeoutMs?: number,
  ): { readonly controller: AbortController; readonly cleanup: () => void } {
    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    if (typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timer = setTimeout(() => controller.abort(), timeoutMs);
    }
    return {
      controller,
      cleanup: () => {
        if (timer) clearTimeout(timer);
        externalSignal?.removeEventListener('abort', onExternalAbort);
      },
    };
  }

  private requireEntry(jobId: string, ownerId?: string): ManagedJobEntry {
    if (this.limits.requireExplicitOwnerId && (!ownerId || ownerId.trim().length === 0)) {
      throw new SmartAudioEditError('JOB_ACCESS_DENIED', 'هویت مالک Job الزامی است.');
    }
    const entry = this.jobs.get(jobId);
    if (!entry) {
      throw new SmartAudioEditError('JOB_NOT_FOUND', `JOB_NOT_FOUND: Job ${jobId} does not exist.`);
    }
    if (ownerId !== undefined && entry.ownerId !== ownerId) {
      throw new SmartAudioEditError('JOB_ACCESS_DENIED', 'دسترسی به این Job مجاز نیست.');
    }
    return entry;
  }

  private sweepExpiredJobs(nowMs = Date.now()): void {
    for (const [jobId, entry] of this.jobs.entries()) {
      if (!entry.activeAbort && nowMs - entry.lastAccessedAtMs > this.limits.jobTtlMs) {
        this.disposeEntryInternal(jobId);
      }
    }
  }

  /**
   * Evicts idle jobs (oldest first) whenever total job count OR retained byte budget exceeds caps.
   * Unlike the previous implementation, active jobs are skipped rather than halting eviction.
   */
  private evictIdleJobsIfNeeded(
    protectedJobId?: string,
    additionalRetainedBytes = 0,
    additionalJobs = 0,
  ): void {
    const candidates = Array.from(this.jobs.entries())
      .filter(([id, entry]) => id !== protectedJobId && !entry.activeAbort)
      .sort((a, b) => a[1].lastAccessedAtMs - b[1].lastAccessedAtMs);

    for (const [jobId] of candidates) {
      const overCount = this.jobs.size + additionalJobs > this.limits.maxRetainedJobs;
      const overBytes = this.getTotalRetainedBytes() + additionalRetainedBytes > this.limits.maxTotalRetainedBytes;
      if (!overCount && !overBytes) break;
      this.disposeEntryInternal(jobId);
    }
  }

  private toSnapshot(entry: ManagedJobEntry): JobSnapshotResponse {
    return {
      job: entry.job,
      filename: entry.session.filename,
      sourceSampleRate: entry.session.sourceSampleRate,
      sourceChannels: entry.session.sourceChannels,
      totalSourceSamples: entry.session.totalSourceSamples,
      sourceDurationSec: entry.session.sourceDurationSec,
      waveformPeaks: entry.audio?.waveformPeaks ?? [],
      transcript: entry.session.transcript,
      asrMetrics: entry.session.asrMetrics,
      edl: entry.session.edl,
      canUndo: entry.session.edlHistoryIndex > 0,
      canRedo: entry.session.edlHistoryIndex < entry.session.edlHistory.length - 1,
      hasPreviewWav: entry.lastPreviewWav !== null,
      hasOutputWav: entry.lastOutputFilePath !== null && fs.existsSync(entry.lastOutputFilePath),
      lastOutputMeta: entry.lastOutputMeta,
      lastValidationSummary: entry.lastValidationSummary,
      stageTrace: entry.session.stageTrace,
    };
  }
}

import type {
  EditDecisionListSnapshot,
  EditProposal,
  EditValidationFailure,
} from '../ai-engine/edit-decision/EditDecisionTypes';
import { EditDecisionEngine } from '../ai-engine/edit-decision/EditDecisionEngine';
import { SpeechEventEngine, type SpeechEventAnalysisResult } from '../ai-engine/speech-events/SpeechEventEngine';
import { AudioRenderEngine } from '../audio-renderer/AudioRenderEngine';
import type {
  AudioRenderConfig,
  AudioRenderResult,
  ChunkedPcmSource,
  RenderCheckpoint,
  RenderLifecycleState,
  RenderProgressSnapshot,
} from '../audio-renderer/AudioRenderTypes';
import { createPlanarArrayPcmSource } from '../audio-renderer/AudioSourceReader';
import type { SampleRate } from '../contracts/timebase.contract';
import type { PersianWordToken } from '../contracts/v1_2';
import { flicksToSamples, flicksToSeconds } from '../engine/timebase';
import {
  getSharedMemoryBudgetManager,
  type MemoryBudgetManager,
} from '../runtime/memory/MemoryBudgetManager';

export type WorkflowLocale = 'fa' | 'en';

export type StudioAsrLifecycleState =
  | 'MODEL_NOT_INSTALLED'
  | 'MODEL_AVAILABLE'
  | 'MODEL_INTEGRITY_FAILURE'
  | 'RUNTIME_UNAVAILABLE'
  | 'MODEL_LOADING'
  | 'MODEL_READY'
  | 'INFERENCE_RUNNING'
  | 'INFERENCE_FAILED'
  | 'NO_SPEECH_DETECTED'
  | 'TRANSCRIPTION_COMPLETED'
  | 'TRANSCRIPTION_CANCELLED';

export interface WorkflowTranscriptSegment {
  readonly id: string;
  readonly speaker: string;
  readonly text: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly startSample: number;
  readonly endSample: number;
}

export interface WorkflowTranscriptVersion {
  readonly versionId: string;
  readonly segments: readonly WorkflowTranscriptSegment[];
  readonly changeSummary: string;
  readonly createdAtMs: number;
  readonly isRawImmutable?: boolean;
}

export interface StudioWorkflowSourceAudio {
  readonly sourceAudioId: string;
  readonly sourceAudioHash: string;
  readonly fileName: string;
  readonly format: string;
  readonly sampleRate: SampleRate;
  readonly channelCount: number;
  readonly bitDepth: number;
  readonly totalSamples: number;
  readonly durationSec: number;
  readonly fileSizeBytes: number;
  readonly importStatus: string;
  readonly isDemoFixture: boolean;
}

export interface StudioWorkflowState {
  readonly projectId: string;
  readonly projectName: string;
  readonly locale: WorkflowLocale;
  readonly theme: 'light' | 'dark';
  readonly sourceAudio: StudioWorkflowSourceAudio | null;
  readonly asrState: StudioAsrLifecycleState;
  readonly asrModelId: string | null;
  readonly asrModelVersion: string | null;
  readonly asrMessage: string | null;
  readonly transcriptVersions: readonly WorkflowTranscriptVersion[];
  readonly speechEventResult: SpeechEventAnalysisResult | null;
  readonly edlSnapshot: EditDecisionListSnapshot | null;
  readonly edlUndoStack: readonly EditDecisionListSnapshot[];
  readonly edlRedoStack: readonly EditDecisionListSnapshot[];
  readonly isAnalyzingEvents: boolean;
  readonly renderState: 'IDLE' | RenderLifecycleState;
  readonly renderProgress: RenderProgressSnapshot | null;
  readonly lastRenderResult: AudioRenderResult | null;
  readonly recoverableCheckpoint: RenderCheckpoint | null;
  readonly exportStatus: 'IDLE' | 'RENDERING' | 'COMPLETED' | 'SAVED_OR_DOWNLOADED' | 'FAILED' | 'CANCELLED';
  readonly exportError: string | null;
  readonly lastExportFileName: string | null;
}

export interface BrowserLocalProjectStore {
  saveProjectSnapshot(key: string, payload: unknown): Promise<void>;
  loadProjectSnapshot(key: string): Promise<unknown | null>;
}

export function createBrowserLocalProjectStore(): BrowserLocalProjectStore {
  const memoryFallback = new Map<string, string>();
  const prefix = 'avapardaz:workflow:';
  return {
    async saveProjectSnapshot(key, payload) {
      const serialized = JSON.stringify(payload);
      memoryFallback.set(key, serialized);
      if (typeof window !== 'undefined' && window.localStorage) {
        try {
          window.localStorage.setItem(`${prefix}${key}`, serialized);
        } catch {
          // ignore storage quota errors
        }
      }
    },
    async loadProjectSnapshot(key) {
      if (typeof window !== 'undefined' && window.localStorage) {
        try {
          const raw = window.localStorage.getItem(`${prefix}${key}`);
          if (raw) return JSON.parse(raw);
        } catch {
          // ignore parse errors
        }
      }
      const mem = memoryFallback.get(key);
      return mem ? JSON.parse(mem) : null;
    },
  };
}

export function buildTranscriptSegmentsFromTokens(
  tokens: readonly PersianWordToken[],
  speakerByTrackId: Record<string, string> = {},
  sampleRate = 48000,
): WorkflowTranscriptSegment[] {
  if (tokens.length === 0) return [];
  const segments: WorkflowTranscriptSegment[] = [];
  let bucket: PersianWordToken[] = [];
  let activeSpeaker =
    tokens[0].speakerName || speakerByTrackId[tokens[0].trackId] || tokens[0].trackId || 'گوینده ۱';

  const flush = () => {
    if (bucket.length === 0) return;
    const first = bucket[0];
    const last = bucket[bucket.length - 1];
    segments.push({
      id: `seg_${segments.length + 1}_${first.id}`,
      speaker: activeSpeaker,
      text: bucket.map((t) => t.displayText || t.normalizedText || t.originalText).join(' ').trim(),
      startSec: flicksToSeconds(first.range.startFlicks),
      endSec: flicksToSeconds(last.range.endFlicks),
      startSample: flicksToSamples(first.range.startFlicks, sampleRate),
      endSample: flicksToSamples(last.range.endFlicks, sampleRate),
    });
    bucket = [];
  };

  for (const tok of tokens) {
    const spk = tok.speakerName || speakerByTrackId[tok.trackId] || tok.trackId || 'گوینده ۱';
    if (spk !== activeSpeaker && bucket.length > 0) {
      flush();
      activeSpeaker = spk;
    }
    bucket.push(tok);
    if (bucket.length >= 16) {
      flush();
    }
  }
  flush();
  return segments;
}

export class StudioWorkflowController {
  private readonly projectStore: BrowserLocalProjectStore;
  private readonly memoryBudgetManager: MemoryBudgetManager;
  private readonly renderEngine: AudioRenderEngine;
  private readonly listeners = new Set<(state: StudioWorkflowState) => void>();
  private state: StudioWorkflowState;
  private sessionEpoch = 0;
  private activeRenderAbort: AbortController | null = null;
  private pauseRequested = false;
  private disposed = false;

  constructor(options: {
    readonly projectStore?: BrowserLocalProjectStore;
    readonly memoryBudgetManager?: MemoryBudgetManager;
    readonly renderEngine?: AudioRenderEngine;
    readonly initialLocale?: WorkflowLocale;
    readonly initialTheme?: 'light' | 'dark';
  } = {}) {
    this.projectStore = options.projectStore ?? createBrowserLocalProjectStore();
    this.memoryBudgetManager = options.memoryBudgetManager ?? getSharedMemoryBudgetManager();
    this.renderEngine =
      options.renderEngine ?? new AudioRenderEngine({ memoryBudgetManager: this.memoryBudgetManager });
    this.state = {
      projectId: 'default-project',
      projectName: 'پروژه بدون نام',
      locale: options.initialLocale ?? 'fa',
      theme: options.initialTheme ?? 'light',
      sourceAudio: null,
      asrState: 'MODEL_NOT_INSTALLED',
      asrModelId: null,
      asrModelVersion: null,
      asrMessage: null,
      transcriptVersions: [],
      speechEventResult: null,
      edlSnapshot: null,
      edlUndoStack: [],
      edlRedoStack: [],
      isAnalyzingEvents: false,
      renderState: 'IDLE',
      renderProgress: null,
      lastRenderResult: null,
      recoverableCheckpoint: null,
      exportStatus: 'IDLE',
      exportError: null,
      lastExportFileName: null,
    };
  }

  public subscribe(listener: (state: StudioWorkflowState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getState(): StudioWorkflowState {
    return this.state;
  }

  private emit(next: StudioWorkflowState): void {
    this.state = next;
    for (const listener of this.listeners) {
      listener(next);
    }
  }

  private disposeActiveArtifact(result: AudioRenderResult | null): void {
    const artifact = result?.outputArtifact as
      | (AudioRenderResult['outputArtifact'] & { dispose?: () => void })
      | null
      | undefined;
    if (artifact && typeof artifact.dispose === 'function') {
      try {
        artifact.dispose();
      } catch {
        // ignore disposal errors
      }
    }
  }

  private attachArtifactToWorkflow(result: AudioRenderResult | null): void {
    const artifact = result?.outputArtifact as
      | (AudioRenderResult['outputArtifact'] & {
          lifecycleState?: string;
          attachToWorkflow?: () => void;
          markActiveInWorkflow?: () => void;
        })
      | null
      | undefined;
    if (!artifact) return;
    if (typeof artifact.markActiveInWorkflow === 'function') {
      artifact.markActiveInWorkflow();
    } else if (typeof artifact.attachToWorkflow === 'function') {
      artifact.attachToWorkflow();
    } else {
      try {
        (artifact as { lifecycleState: string }).lifecycleState = 'ACTIVE_IN_WORKFLOW';
      } catch {
        // read-only proxy
      }
    }
  }

  public openProject(params: {
    readonly projectId: string;
    readonly projectName: string;
    readonly sourceAudio: StudioWorkflowSourceAudio;
    readonly initialSegments?: readonly WorkflowTranscriptSegment[];
  }): void {
    this.sessionEpoch++;
    this.activeRenderAbort?.abort();
    this.activeRenderAbort = null;
    this.disposeActiveArtifact(this.state.lastRenderResult);

    const initialSegments = params.initialSegments ?? [];
    const initialVersion: WorkflowTranscriptVersion[] =
      initialSegments.length > 0
        ? [
            {
              versionId: `tv_${Date.now()}`,
              segments: initialSegments,
              changeSummary: 'Initial transcript',
              createdAtMs: Date.now(),
              isRawImmutable: true,
            },
          ]
        : [];

    this.emit({
      ...this.state,
      projectId: params.projectId,
      projectName: params.projectName,
      sourceAudio: params.sourceAudio,
      transcriptVersions: initialVersion,
      speechEventResult: null,
      edlSnapshot: null,
      edlUndoStack: [],
      edlRedoStack: [],
      isAnalyzingEvents: false,
      renderState: 'IDLE',
      renderProgress: null,
      lastRenderResult: null,
      recoverableCheckpoint: null,
      exportStatus: 'IDLE',
      exportError: null,
      lastExportFileName: null,
    });
  }

  public setTheme(theme: 'light' | 'dark'): void {
    if (this.state.theme === theme) return;
    this.emit({ ...this.state, theme });
  }

  public setLocale(locale: WorkflowLocale): void {
    if (this.state.locale === locale) return;
    this.emit({ ...this.state, locale });
  }

  public setAsrState(params: {
    readonly state: StudioAsrLifecycleState;
    readonly modelId?: string | null;
    readonly modelVersion?: string | null;
    readonly message?: string | null;
  }): void {
    this.emit({
      ...this.state,
      asrState: params.state,
      asrModelId: params.modelId !== undefined ? params.modelId : this.state.asrModelId,
      asrModelVersion:
        params.modelVersion !== undefined ? params.modelVersion : this.state.asrModelVersion,
      asrMessage: params.message !== undefined ? params.message : this.state.asrMessage,
    });
  }

  public syncTranscriptFromSegments(params: {
    readonly segments: readonly WorkflowTranscriptSegment[];
    readonly changeSummary: string;
    readonly establishRawIfEmpty?: boolean;
  }): void {
    const prev = this.state.transcriptVersions;
    const nextVersion: WorkflowTranscriptVersion = {
      versionId: `tv_${Date.now()}_${prev.length + 1}`,
      segments: [...params.segments],
      changeSummary: params.changeSummary,
      createdAtMs: Date.now(),
      isRawImmutable: params.establishRawIfEmpty && prev.length === 0 ? true : false,
    };
    this.emit({
      ...this.state,
      transcriptVersions: [...prev, nextVersion],
    });
  }

  public async analyzeSpeechEventsAndBuildEdl(params: {
    readonly trackId: string;
    readonly pcmMono: Float32Array;
    readonly sampleRate: SampleRate;
    readonly wordTokens: readonly PersianWordToken[];
  }): Promise<{
    readonly ok: boolean;
    readonly eventResult: SpeechEventAnalysisResult | null;
    readonly edl: EditDecisionListSnapshot | null;
  }> {
    const epoch = this.sessionEpoch;
    const sourceAudio = this.state.sourceAudio;
    this.emit({ ...this.state, isAnalyzingEvents: true });

    try {
      const eventResult = await SpeechEventEngine.analyzeRecording({
        trackId: params.trackId,
        sourceId: sourceAudio?.sourceAudioId ?? this.state.projectId,
        sampleRate: params.sampleRate,
        totalSamples: params.pcmMono.length,
        pcmMono: params.pcmMono,
        wordTokens: params.wordTokens,
        memoryBudgetManager: this.memoryBudgetManager,
      });

      if (this.disposed || epoch !== this.sessionEpoch) {
        return { ok: false, eventResult: null, edl: null };
      }

      const latestTranscript =
        this.state.transcriptVersions[this.state.transcriptVersions.length - 1];
      const edl = await EditDecisionEngine.generateEdl(
        {
          context: {
            projectId: this.state.projectId,
            sourceAudioId: sourceAudio?.sourceAudioId ?? this.state.projectId,
            sourceAudioHash: sourceAudio?.sourceAudioHash ?? `sha_${this.state.projectId}`,
            transcriptVersion: latestTranscript?.versionId ?? 'tv_initial',
            sampleRate: params.sampleRate,
            totalSourceSamples: params.pcmMono.length,
          },
          events: eventResult.events,
          pcmMono: params.pcmMono,
        },
        this.memoryBudgetManager,
      );

      if (this.disposed || epoch !== this.sessionEpoch) {
        return { ok: false, eventResult: null, edl: null };
      }

      this.emit({
        ...this.state,
        speechEventResult: eventResult,
        edlSnapshot: edl,
        edlUndoStack: [],
        edlRedoStack: [],
        isAnalyzingEvents: false,
      });

      void this.projectStore.saveProjectSnapshot(this.state.projectId, {
        projectId: this.state.projectId,
        edlId: edl.edlId,
        savedAtMs: Date.now(),
      });

      return { ok: true, eventResult, edl };
    } catch {
      if (!this.disposed && epoch === this.sessionEpoch) {
        this.emit({ ...this.state, isAnalyzingEvents: false });
      }
      return { ok: false, eventResult: null, edl: null };
    }
  }

  public applyHumanDecision(params: {
    readonly action: 'APPROVE' | 'REJECT' | 'REQUEST_REVIEW';
    readonly proposalId: string;
    readonly reason?: string;
  }): {
    readonly ok: boolean;
    readonly snapshot: EditDecisionListSnapshot | null;
    readonly updatedProposal: EditProposal | null;
    readonly failure: EditValidationFailure | null;
  } {
    const currentEdl = this.state.edlSnapshot;
    if (!currentEdl) {
      return {
        ok: false,
        snapshot: null,
        updatedProposal: null,
        failure: {
          code: 'MISSING_EVENT_PROVENANCE',
          severity: 'ERROR',
          proposalId: params.proposalId,
          message: 'No active EDL snapshot.',
          actionableFix: 'Run speech event analysis first.',
        },
      };
    }

    const res =
      params.action === 'APPROVE'
        ? EditDecisionEngine.approveProposal(currentEdl, params.proposalId, {
            reason: params.reason,
          })
        : params.action === 'REJECT'
          ? EditDecisionEngine.rejectProposal(currentEdl, params.proposalId, {
              reason: params.reason,
            })
          : EditDecisionEngine.requestReview(currentEdl, params.proposalId, {
              reason: params.reason,
            });

    if (res.ok) {
      this.emit({
        ...this.state,
        edlSnapshot: res.snapshot,
        edlUndoStack: [...this.state.edlUndoStack, currentEdl],
        edlRedoStack: [],
      });
    }
    return res;
  }

  public reviseProposalBoundaries(params: {
    readonly proposalId: string;
    readonly newStartSample: number;
    readonly newEndSample: number;
    readonly reason?: string;
  }): {
    readonly ok: boolean;
    readonly snapshot: EditDecisionListSnapshot | null;
    readonly updatedProposal: EditProposal | null;
    readonly failure: EditValidationFailure | null;
  } {
    const currentEdl = this.state.edlSnapshot;
    if (!currentEdl) {
      return {
        ok: false,
        snapshot: null,
        updatedProposal: null,
        failure: {
          code: 'MISSING_EVENT_PROVENANCE',
          severity: 'ERROR',
          proposalId: params.proposalId,
          message: 'No active EDL snapshot.',
          actionableFix: 'Run speech event analysis first.',
        },
      };
    }
    const res = EditDecisionEngine.reviseProposalBoundaries(
      currentEdl,
      params.proposalId,
      {
        startSample: params.newStartSample,
        endSample: params.newEndSample,
      },
      { reason: params.reason },
    );
    if (res.ok) {
      this.emit({
        ...this.state,
        edlSnapshot: res.snapshot,
        edlUndoStack: [...this.state.edlUndoStack, currentEdl],
        edlRedoStack: [],
      });
    }
    return res;
  }

  public undoEdlDecision(): boolean {
    if (this.state.edlUndoStack.length === 0 || !this.state.edlSnapshot) return false;
    const prev = this.state.edlUndoStack[this.state.edlUndoStack.length - 1];
    this.emit({
      ...this.state,
      edlSnapshot: prev,
      edlUndoStack: this.state.edlUndoStack.slice(0, -1),
      edlRedoStack: [...this.state.edlRedoStack, this.state.edlSnapshot],
    });
    return true;
  }

  public redoEdlDecision(): boolean {
    if (this.state.edlRedoStack.length === 0 || !this.state.edlSnapshot) return false;
    const next = this.state.edlRedoStack[this.state.edlRedoStack.length - 1];
    this.emit({
      ...this.state,
      edlSnapshot: next,
      edlUndoStack: [...this.state.edlUndoStack, this.state.edlSnapshot],
      edlRedoStack: this.state.edlRedoStack.slice(0, -1),
    });
    return true;
  }

  public async startRender(params: {
    readonly pcmChannels: readonly Float32Array[];
    readonly config: AudioRenderConfig;
    readonly resumeCheckpoint?: RenderCheckpoint | null;
    readonly wordDeletionSnapshotId?: string;
    readonly wordDeletionSnapshotDigest?: string;
    readonly nowMs?: number;
  }): Promise<AudioRenderResult | null> {
    const epoch = this.sessionEpoch;
    const sourceAudio = this.state.sourceAudio;
    const edl = this.state.edlSnapshot;
    if (!sourceAudio || !edl) {
      this.emit({
        ...this.state,
        renderState: 'FAILED',
        exportStatus: 'FAILED',
        exportError: 'Source audio or EDL snapshot is missing.',
      });
      return null;
    }

    this.activeRenderAbort?.abort();
    const abortCtrl = new AbortController();
    this.activeRenderAbort = abortCtrl;
    this.pauseRequested = false;

    this.disposeActiveArtifact(this.state.lastRenderResult);
    this.emit({
      ...this.state,
      renderState: 'QUEUED',
      exportStatus: 'RENDERING',
      exportError: null,
      lastRenderResult: null,
    });

    const source: ChunkedPcmSource = createPlanarArrayPcmSource({
      sourceAudioId: sourceAudio.sourceAudioId,
      sourceAudioHash: sourceAudio.sourceAudioHash,
      sampleRate: sourceAudio.sampleRate,
      channels: params.pcmChannels,
    });

    const request = {
      edl,
      source,
      expectedSourceAudioHash: edl.sourceAudioHash,
      expectedTranscriptVersion: edl.transcriptVersion,
      expectedEdlVersion: edl.edlVersion,
      config: params.config,
      wordDeletionSnapshotId: params.wordDeletionSnapshotId,
      wordDeletionSnapshotDigest: params.wordDeletionSnapshotDigest,
      abortSignal: abortCtrl.signal,
      shouldPauseUser: () => this.pauseRequested,
      nowMs: params.nowMs,
      onProgress: (snap: RenderProgressSnapshot) => {
        if (this.disposed || epoch !== this.sessionEpoch) return;
        this.emit({
          ...this.state,
          renderState: snap.state,
          renderProgress: snap,
        });
      },
    };

    const result = params.resumeCheckpoint
      ? await this.renderEngine.resumeFromCheckpoint(request, params.resumeCheckpoint)
      : await this.renderEngine.render(request);

    if (this.disposed || epoch !== this.sessionEpoch) {
      this.disposeActiveArtifact(result);
      return result;
    }

    if (result.ok) {
      this.attachArtifactToWorkflow(result);
    } else {
      this.disposeActiveArtifact(result);
    }

    const nextExportStatus =
      result.state === 'COMPLETED' && result.ok
        ? 'COMPLETED'
        : result.state === 'CANCELLED'
          ? 'CANCELLED'
          : 'FAILED';

    this.emit({
      ...this.state,
      renderState: result.state,
      lastRenderResult: result.ok ? result : null,
      recoverableCheckpoint: result.checkpoint,
      exportStatus: nextExportStatus,
      exportError: result.ok ? null : (result.failureReason ?? 'Audio render failed.'),
    });

    return result;
  }

  public requestPauseRender(): void {
    this.pauseRequested = true;
  }

  public cancelRender(): void {
    this.activeRenderAbort?.abort();
  }

  public markExportSaved(fileName: string): void {
    this.emit({
      ...this.state,
      exportStatus: 'SAVED_OR_DOWNLOADED',
      lastExportFileName: fileName,
    });
  }

  public dispose(): void {
    this.disposed = true;
    this.sessionEpoch++;
    this.activeRenderAbort?.abort();
    this.activeRenderAbort = null;
    this.disposeActiveArtifact(this.state.lastRenderResult);
    this.listeners.clear();
  }
}

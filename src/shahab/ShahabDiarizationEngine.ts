import crypto from 'node:crypto';
import path from 'node:path';
import type { AlignmentResult } from './ShahabAlignmentEngine.ts';

export const SHAHAB_DIARIZATION_CONTRACT_VERSION = '1.0.0';
const FLICKS_PER_SECOND = 705_600_000;

export type AttributionGranularity = 'SEGMENT_LEVEL' | 'TURN_LEVEL';
export type DiarizationStatus = 'QUEUED' | 'COMPLETED' | 'CANCELLED' | 'UNSUPPORTED';

export interface DiarizationCapabilityReport {
  readonly contractVersion: string;
  readonly supported: boolean;
  readonly embeddingsRetained: false;
  readonly voiceprintPersistenceSupported: false;
  readonly crossRecordingTrackingSupported: false;
  readonly notes: string;
}

export interface DiarizationRequestInput {
  readonly requestId?: string;
  readonly audioId?: string;
  readonly pcmFloat32?: Float32Array;
  readonly sampleRateHz?: number;
  readonly durationSec?: number;
  readonly filePath?: string;
  readonly maxSpeakers?: number;
}

export interface DiarizationTurn {
  readonly turnId: string;
  readonly speakerId: string;
  readonly kind: 'SPEECH_ACTIVITY' | 'OVERLAP';
  readonly range: {
    readonly startSample: number;
    readonly endSample: number;
    readonly startFlicks: number;
    readonly endFlicks: number;
    readonly startSec: number;
    readonly endSec: number;
  };
}

export interface DiarizationResult {
  readonly requestId: string;
  readonly backendMode: 'EPHEMERAL_ENERGY_VAD_TURN_DETECTION' | 'UNSUPPORTED_WITHOUT_EMBEDDING_MODEL';
  readonly detectedSpeakerCount: number;
  readonly overlapDurationMs: number;
  readonly privacyAudit: {
    readonly embeddingsRetained: false;
    readonly speakerVoiceprintsPersisted: false;
    readonly scope: 'SINGLE_RECORDING_ONLY';
  };
  readonly latencyMs: number;
  readonly turns: readonly DiarizationTurn[];
}

export interface SpeakerRevisionOperation {
  readonly turnId: string;
  readonly newSpeakerId: string;
  readonly reason?: string;
}

export interface TranscriptSpeakerAttributionResult {
  readonly granularity: AttributionGranularity;
  readonly attributions: readonly {
    readonly segmentId: string;
    readonly text: string;
    readonly speakerId: string | null;
    readonly startFlicks: number | null;
    readonly endFlicks: number | null;
  }[];
}

interface DiarizationRequestState {
  readonly requestId: string;
  readonly status: DiarizationStatus;
  readonly input: DiarizationRequestInput;
}

export class ShahabDiarizationEngine {
  private readonly authorizedWorkspaceRoot: string;
  private readonly requests = new Map<string, DiarizationRequestState>();
  private readonly results = new Map<string, DiarizationResult>();
  private readonly undoStacks = new Map<string, DiarizationResult[]>();

  constructor(authorizedWorkspaceRoot = process.cwd()) {
    this.authorizedWorkspaceRoot = path.resolve(authorizedWorkspaceRoot);
  }

  public inspectDiarizationCapabilities(): DiarizationCapabilityReport {
    return {
      contractVersion: SHAHAB_DIARIZATION_CONTRACT_VERSION,
      supported: true,
      embeddingsRetained: false,
      voiceprintPersistenceSupported: false,
      crossRecordingTrackingSupported: false,
      notes: 'Recording-scoped ephemeral turn segmentation with zero persistent biometric embeddings.',
    };
  }

  public createDiarizationRequest(input: DiarizationRequestInput): DiarizationRequestState {
    if (input.filePath) {
      const resolved = path.resolve(input.filePath);
      const rel = path.relative(this.authorizedWorkspaceRoot, resolved);
      if (rel.startsWith('..') || path.isAbsolute(rel)) {
        throw new Error(`Diarization file path "${input.filePath}" escapes authorized workspace root.`);
      }
    }
    const requestId = input.requestId || `diar-${crypto.randomUUID()}`;
    const state: DiarizationRequestState = {
      requestId,
      status: 'QUEUED',
      input,
    };
    this.requests.set(requestId, state);
    return state;
  }

  public submitDiarization(requestIdOrInput: string | DiarizationRequestInput): DiarizationResult {
    const started = performance.now();
    const state =
      typeof requestIdOrInput === 'string'
        ? this.requests.get(requestIdOrInput)
        : this.createDiarizationRequest(requestIdOrInput);

    if (!state) {
      throw new Error(`Diarization request "${String(requestIdOrInput)}" not found.`);
    }

    const input = state.input;
    const sampleRateHz = Math.max(8000, Math.round(input.sampleRateHz ?? 16000));
    const pcm = input.pcmFloat32;
    const turns: DiarizationTurn[] = [];

    if (pcm && pcm.length > 0) {
      const frameLen = Math.max(160, Math.round(sampleRateHz * 0.05));
      const speechThreshold = 0.012;
      let activeStart: number | null = null;
      let turnIndex = 0;

      for (let i = 0; i < pcm.length; i += frameLen) {
        const end = Math.min(pcm.length, i + frameLen);
        let energy = 0;
        for (let k = i; k < end; k++) {
          energy += pcm[k] * pcm[k];
        }
        const rms = Math.sqrt(energy / Math.max(1, end - i));
        if (rms >= speechThreshold) {
          if (activeStart === null) activeStart = i;
        } else if (activeStart !== null) {
          if (i - activeStart >= sampleRateHz * 0.2) {
            turnIndex += 1;
            turns.push({
              turnId: `turn-${turnIndex}`,
              speakerId: 'SPEAKER_01',
              kind: 'SPEECH_ACTIVITY',
              range: {
                startSample: activeStart,
                endSample: i,
                startFlicks: Math.round((activeStart * FLICKS_PER_SECOND) / sampleRateHz),
                endFlicks: Math.round((i * FLICKS_PER_SECOND) / sampleRateHz),
                startSec: Number((activeStart / sampleRateHz).toFixed(6)),
                endSec: Number((i / sampleRateHz).toFixed(6)),
              },
            });
          }
          activeStart = null;
        }
      }
      if (activeStart !== null && pcm.length - activeStart >= sampleRateHz * 0.1) {
        turnIndex += 1;
        turns.push({
          turnId: `turn-${turnIndex}`,
          speakerId: 'SPEAKER_01',
          kind: 'SPEECH_ACTIVITY',
          range: {
            startSample: activeStart,
            endSample: pcm.length,
            startFlicks: Math.round((activeStart * FLICKS_PER_SECOND) / sampleRateHz),
            endFlicks: Math.round((pcm.length * FLICKS_PER_SECOND) / sampleRateHz),
            startSec: Number((activeStart / sampleRateHz).toFixed(6)),
            endSec: Number((pcm.length / sampleRateHz).toFixed(6)),
          },
        });
      }
    } else if (typeof input.durationSec === 'number' && input.durationSec > 0) {
      const endSample = Math.round(input.durationSec * sampleRateHz);
      turns.push({
        turnId: 'turn-1',
        speakerId: 'SPEAKER_01',
        kind: 'SPEECH_ACTIVITY',
        range: {
          startSample: 0,
          endSample,
          startFlicks: 0,
          endFlicks: Math.round((endSample * FLICKS_PER_SECOND) / sampleRateHz),
          startSec: 0,
          endSec: Number((endSample / sampleRateHz).toFixed(6)),
        },
      });
    }

    const speakers = new Set(turns.map((t) => t.speakerId));
    const result: DiarizationResult = {
      requestId: state.requestId,
      backendMode: 'EPHEMERAL_ENERGY_VAD_TURN_DETECTION',
      detectedSpeakerCount: speakers.size,
      overlapDurationMs: 0,
      privacyAudit: {
        embeddingsRetained: false,
        speakerVoiceprintsPersisted: false,
        scope: 'SINGLE_RECORDING_ONLY',
      },
      latencyMs: Number((performance.now() - started).toFixed(3)),
      turns,
    };

    this.requests.set(state.requestId, { ...state, status: 'COMPLETED' });
    this.results.set(state.requestId, result);
    this.undoStacks.set(state.requestId, []);
    return result;
  }

  public getDiarizationStatus(requestId: string): { readonly requestId: string; readonly status: DiarizationStatus } {
    const req = this.requests.get(requestId);
    if (!req) {
      throw new Error(`Diarization request "${requestId}" not found.`);
    }
    return { requestId: req.requestId, status: req.status };
  }

  public getDiarizationResult(requestId: string): DiarizationResult {
    const res = this.results.get(requestId);
    if (!res) {
      throw new Error(`Diarization result "${requestId}" not found.`);
    }
    return res;
  }

  public cancelDiarization(requestId: string): { readonly requestId: string; readonly cancelled: boolean; readonly status: DiarizationStatus } {
    const req = this.requests.get(requestId);
    if (!req) {
      throw new Error(`Diarization request "${requestId}" not found.`);
    }
    if (req.status === 'COMPLETED') {
      return { requestId, cancelled: false, status: req.status };
    }
    this.requests.set(requestId, { ...req, status: 'CANCELLED' });
    return { requestId, cancelled: true, status: 'CANCELLED' };
  }

  public reviseSpeakerAssignment(requestId: string, operation: SpeakerRevisionOperation): DiarizationResult {
    const current = this.getDiarizationResult(requestId);
    const stack = this.undoStacks.get(requestId) ?? [];
    stack.push(current);
    this.undoStacks.set(requestId, stack);

    const updatedTurns = current.turns.map((t) =>
      t.turnId === operation.turnId ? { ...t, speakerId: operation.newSpeakerId } : t,
    );
    const speakers = new Set(updatedTurns.map((t) => t.speakerId));
    const revised: DiarizationResult = {
      ...current,
      detectedSpeakerCount: speakers.size,
      turns: updatedTurns,
    };
    this.results.set(requestId, revised);
    return revised;
  }

  public undoLastSpeakerRevision(requestId: string): DiarizationResult {
    const current = this.getDiarizationResult(requestId);
    const stack = this.undoStacks.get(requestId) ?? [];
    const previous = stack.pop();
    if (!previous) return current;
    this.results.set(requestId, previous);
    return previous;
  }

  public disposeDiarizationResult(requestId: string): boolean {
    const a = this.requests.delete(requestId);
    const b = this.results.delete(requestId);
    this.undoStacks.delete(requestId);
    return a || b;
  }
}

export function attributeTranscriptWithDiarization(
  alignment: AlignmentResult,
  diarization: DiarizationResult,
  requestedGranularity: AttributionGranularity,
): TranscriptSpeakerAttributionResult {
  const attributions = alignment.segments.map((seg) => {
    let speakerId: string | null = null;
    if (seg.acousticRange) {
      let bestOverlap = 0;
      for (const turn of diarization.turns) {
        const overlapStart = Math.max(seg.acousticRange.startFlicks, turn.range.startFlicks);
        const overlapEnd = Math.min(seg.acousticRange.endFlicks, turn.range.endFlicks);
        const overlap = overlapEnd - overlapStart;
        if (overlap > bestOverlap) {
          bestOverlap = overlap;
          speakerId = turn.speakerId;
        }
      }
    } else if (diarization.turns.length === 1) {
      speakerId = diarization.turns[0].speakerId;
    }

    return {
      segmentId: seg.segmentId,
      text: seg.text,
      speakerId,
      startFlicks: seg.acousticRange?.startFlicks ?? null,
      endFlicks: seg.acousticRange?.endFlicks ?? null,
    };
  });

  return {
    granularity: requestedGranularity,
    attributions,
  };
}

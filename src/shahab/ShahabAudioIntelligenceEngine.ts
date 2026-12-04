import crypto from 'node:crypto';
import path from 'node:path';

export const SHAHAB_AUDIO_INTELLIGENCE_CONTRACT_VERSION = '1.0.0';

export interface AudioIntelCapabilityReport {
  readonly contractVersion: string;
  readonly supportedClasses: readonly ('SPEECH' | 'SILENCE' | 'AMBIENT_NOISE' | 'CLIPPING_RISK')[];
  readonly mutatesSourceAudio: false;
}

export interface AudioSceneAnalysisInput {
  readonly audioId: string;
  readonly pcmFloat32?: Float32Array;
  readonly sampleRateHz?: number;
  readonly durationSec?: number;
  readonly filePath?: string;
}

export interface AudioSceneEvent {
  readonly eventId: string;
  readonly category: 'SPEECH' | 'SILENCE' | 'AMBIENT_NOISE' | 'CLIPPING_RISK';
  readonly startSample: number;
  readonly endSample: number;
  readonly startSec: number;
  readonly endSec: number;
  readonly peakDbfs: number;
}

export interface AudioSceneAnalysisResult {
  readonly analysisId: string;
  readonly audioId: string;
  readonly events: readonly AudioSceneEvent[];
  readonly overlappingEventPairsCount: number;
  readonly coverageCrossCheck: {
    readonly status: 'COMPLETE' | 'NO_AUDIO_SAMPLES';
    readonly analyzedDurationSec: number;
  };
}

export class ShahabAudioIntelligenceEngine {
  private readonly authorizedWorkspaceRoot: string;
  private readonly analyses = new Map<string, AudioSceneAnalysisResult>();

  constructor(authorizedWorkspaceRoot = process.cwd()) {
    this.authorizedWorkspaceRoot = path.resolve(authorizedWorkspaceRoot);
  }

  public getCapabilities(): AudioIntelCapabilityReport {
    return {
      contractVersion: SHAHAB_AUDIO_INTELLIGENCE_CONTRACT_VERSION,
      supportedClasses: ['SPEECH', 'SILENCE', 'AMBIENT_NOISE', 'CLIPPING_RISK'],
      mutatesSourceAudio: false,
    };
  }

  public analyzeAudioScene(input: AudioSceneAnalysisInput): AudioSceneAnalysisResult {
    if (input.filePath) {
      const resolved = path.resolve(input.filePath);
      const rel = path.relative(this.authorizedWorkspaceRoot, resolved);
      if (rel.startsWith('..') || path.isAbsolute(rel)) {
        throw new Error(`Audio scene path "${input.filePath}" escapes authorized workspace root.`);
      }
    }

    const analysisId = `scene-${crypto.randomUUID()}`;
    const sampleRateHz = Math.max(8000, Math.round(input.sampleRateHz ?? 16000));
    const pcm = input.pcmFloat32;
    const events: AudioSceneEvent[] = [];

    if (pcm && pcm.length > 0) {
      const windowSamples = Math.max(160, Math.round(sampleRateHz * 0.2));
      let eventIdx = 0;

      for (let start = 0; start < pcm.length; start += windowSamples) {
        const end = Math.min(pcm.length, start + windowSamples);
        let sumSq = 0;
        let peak = 0;
        for (let i = start; i < end; i++) {
          const abs = Math.abs(pcm[i]);
          if (abs > peak) peak = abs;
          sumSq += pcm[i] * pcm[i];
        }
        const rms = Math.sqrt(sumSq / Math.max(1, end - start));
        const peakDbfs = peak > 0 ? Number((20 * Math.log10(peak)).toFixed(2)) : -96;
        const category: AudioSceneEvent['category'] =
          peak >= 0.99
            ? 'CLIPPING_RISK'
            : rms < 0.005
              ? 'SILENCE'
              : rms < 0.02
                ? 'AMBIENT_NOISE'
                : 'SPEECH';

        const prev = events[events.length - 1];
        if (prev && prev.category === category && prev.endSample === start) {
          events[events.length - 1] = {
            ...prev,
            endSample: end,
            endSec: Number((end / sampleRateHz).toFixed(6)),
            peakDbfs: Math.max(prev.peakDbfs, peakDbfs),
          };
        } else {
          eventIdx += 1;
          events.push({
            eventId: `evt-${eventIdx}`,
            category,
            startSample: start,
            endSample: end,
            startSec: Number((start / sampleRateHz).toFixed(6)),
            endSec: Number((end / sampleRateHz).toFixed(6)),
            peakDbfs,
          });
        }
      }

      const result: AudioSceneAnalysisResult = {
        analysisId,
        audioId: input.audioId,
        events,
        overlappingEventPairsCount: 0,
        coverageCrossCheck: {
          status: 'COMPLETE',
          analyzedDurationSec: Number((pcm.length / sampleRateHz).toFixed(6)),
        },
      };
      this.analyses.set(analysisId, result);
      return result;
    }

    const fallback: AudioSceneAnalysisResult = {
      analysisId,
      audioId: input.audioId,
      events: [],
      overlappingEventPairsCount: 0,
      coverageCrossCheck: {
        status: 'NO_AUDIO_SAMPLES',
        analyzedDurationSec: input.durationSec ?? 0,
      },
    };
    this.analyses.set(analysisId, fallback);
    return fallback;
  }

  public dispose(): void {
    this.analyses.clear();
  }
}

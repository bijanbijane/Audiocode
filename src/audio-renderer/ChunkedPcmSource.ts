import type { SampleRate } from '../contracts/timebase.contract';

/**
 * Minimal range-readable PCM source contract shared by editing analysis and rendering.
 * Kept outside AudioRenderTypes to prevent the edit-decision and renderer type modules
 * from depending on each other.
 */
export interface ChunkedPcmSource {
  readonly sourceAudioId: string;
  readonly sourceAudioHash: string;
  readonly sampleRate: SampleRate;
  readonly channelCount: number;
  readonly totalSamples: number;
  /** Reads [startSample, startSample + sampleCount) as planar Float32Array[channel] */
  readPlanarRange(startSample: number, sampleCount: number): Promise<Float32Array[]>;
}

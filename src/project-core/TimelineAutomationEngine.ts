import { Flicks, SampleRate, TimeMath } from '../contracts/timebase.contract';

export type AutomationParameterName = 'GAIN_DB' | 'PAN' | 'BYPASS';

export interface AutomationPoint {
  readonly timeFlicks: Flicks;
  readonly value: number;
}

export interface AutomationLane {
  readonly id?: string;
  readonly targetNodeOrTrackId: string;
  readonly parameterName: AutomationParameterName;
  readonly points: readonly AutomationPoint[];
  readonly enabled?: boolean;
}

export class TimelineAutomationEngine {
  public static evaluateLinearAtFlicks(lane: AutomationLane, flicks: Flicks): number {
    if (!lane.points || lane.points.length === 0) return 0;
    if (lane.points.length === 1) return lane.points[0].value;
    if (flicks <= lane.points[0].timeFlicks) return lane.points[0].value;
    const last = lane.points[lane.points.length - 1];
    if (flicks >= last.timeFlicks) return last.value;

    for (let i = 0; i < lane.points.length - 1; i++) {
      const a = lane.points[i];
      const b = lane.points[i + 1];
      if (flicks >= a.timeFlicks && flicks <= b.timeFlicks) {
        const span = b.timeFlicks - a.timeFlicks;
        if (span <= 0) return b.value;
        const ratio = (flicks - a.timeFlicks) / span;
        return a.value + ratio * (b.value - a.value);
      }
    }
    return last.value;
  }

  public static applyGainAutomationToChunkInPlace(
    lane: AutomationLane,
    channels: readonly Float32Array[],
    windowStartFlicks: Flicks,
    sampleRate: SampleRate,
  ): void {
    if (lane.enabled === false || lane.parameterName !== 'GAIN_DB' || lane.points.length === 0) {
      return;
    }
    if (channels.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
      return;
    }
    const frameCount = channels[0].length;
    for (let i = 0; i < frameCount; i++) {
      const sampleFlicks = windowStartFlicks + TimeMath.samplesToFlicks(i, sampleRate);
      const gainDb = this.evaluateLinearAtFlicks(lane, sampleFlicks);
      if (!Number.isFinite(gainDb) || gainDb === 0) continue;
      const linearGain = Math.pow(10, Math.max(-96, Math.min(24, gainDb)) / 20);
      for (let ch = 0; ch < channels.length; ch++) {
        const buf = channels[ch];
        if (i < buf.length) {
          buf[i] *= linearGain;
        }
      }
    }
  }
}

import { FLICKS_PER_SECOND } from '../contracts/v1_2';

export function secondsToFlicks(seconds: number): number {
  if (!Number.isFinite(seconds)) return 0;
  return Math.round(seconds * FLICKS_PER_SECOND);
}

export function msToFlicks(ms: number): number {
  if (!Number.isFinite(ms)) return 0;
  return Math.round((ms / 1000) * FLICKS_PER_SECOND);
}

export function flicksToSeconds(flicks: number): number {
  if (!Number.isFinite(flicks)) return 0;
  return flicks / FLICKS_PER_SECOND;
}

export function flicksToSamples(flicks: number, sampleRate: number): number {
  if (!Number.isFinite(flicks) || !Number.isFinite(sampleRate) || sampleRate <= 0) return 0;
  return Math.round((flicks / FLICKS_PER_SECOND) * sampleRate);
}

export function samplesToFlicks(samples: number, sampleRate: number): number {
  if (!Number.isFinite(samples) || !Number.isFinite(sampleRate) || sampleRate <= 0) return 0;
  return Math.round((samples / sampleRate) * FLICKS_PER_SECOND);
}

export function formatTimecode(
  seconds: number,
  format: 'mm:ss.ms' | 'hh:mm:ss' = 'mm:ss.ms',
): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const cs = Math.floor((safe - Math.floor(safe)) * 100);
  if (format === 'hh:mm:ss') {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  const totalMins = Math.floor(safe / 60);
  return `${String(totalMins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

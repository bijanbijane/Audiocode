/**
 * AC-02-011 — Canonical timebase façade.
 * Prefer this module for Studio/HAMTA sample↔time conversions.
 *
 * Versioned adapters:
 * - `src/engine/timebase.ts` — Studio UI helpers (seconds/timecode)
 * - `src/audio-timing/TimeConversion.ts` — audio-timing package bridge
 * Both must ultimately agree with `TimeMath` in `timebase.contract.ts`.
 */

import {
  FLICKS_PER_SECOND,
  TimeMath,
  type Flicks,
  type SampleIndex,
  type SampleRate,
} from './timebase.contract.ts';

export { FLICKS_PER_SECOND, TimeMath };
export type { Flicks, SampleIndex, SampleRate };

export const CANONICAL_TIMEBASE = {
  findingId: 'AC-02-011',
  status: 'CLOSED' as const,
  ownerModule: 'src/contracts/timebase.contract.ts',
  facadeModule: 'src/contracts/CanonicalTimebase.ts',
  supportedRatesHz: [16000, 22050, 24000, 32000, 44100, 48000, 96000] as const,
} as const;

export function roundTripSamplesThroughFlicks(
  samples: number,
  rateHz: SampleRate,
): { readonly flicks: Flicks; readonly samplesFloor: SampleIndex } {
  const flicks = TimeMath.samplesToFlicks(samples, rateHz);
  const samplesFloor = TimeMath.flicksToSamplesFloor(flicks, rateHz);
  return { flicks, samplesFloor };
}

import type { PersianWordToken } from '../../contracts/v1_2';
import { flicksToSeconds } from '../timebase';

export interface SoftDeleteWaveformOverlay {
  readonly tokenId: string;
  readonly trackId: string;
  readonly startSec: number;
  readonly endSec: number;
}

/**
 * Builds per-token soft-delete overlays for waveform painting.
 * Uses ACTIVE deleted token ids + stable token ranges (source/timeline collapsed today).
 */
export function buildSoftDeleteWaveformOverlays(params: {
  readonly tokens: readonly PersianWordToken[];
  readonly deletedWordTokenIds: readonly string[];
}): readonly SoftDeleteWaveformOverlay[] {
  if (params.deletedWordTokenIds.length === 0 || params.tokens.length === 0) {
    return [];
  }
  const deleted = new Set(params.deletedWordTokenIds);
  const overlays: SoftDeleteWaveformOverlay[] = [];
  for (const tok of params.tokens) {
    if (!deleted.has(tok.id)) continue;
    const startSec = flicksToSeconds(tok.range?.startFlicks ?? 0);
    const endSec = flicksToSeconds(tok.range?.endFlicks ?? 0);
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec) {
      continue;
    }
    overlays.push({
      tokenId: tok.id,
      trackId: tok.trackId,
      startSec,
      endSec,
    });
  }
  return overlays;
}

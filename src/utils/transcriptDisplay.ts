import type { PersianWordToken } from '../contracts/v1_2';
import { secondsToFlicks } from '../engine/timebase';
import { normalizePersianText } from '../engine/persianText';

export interface CompanionTranscriptTokenInput {
  word?: string;
  text?: string;
  startSec?: number;
  endSec?: number;
  startMs?: number;
  endMs?: number;
  confidence?: number;
}

export function buildCompanionTranscriptTokens(
  input: ReadonlyArray<CompanionTranscriptTokenInput>,
  trackId = 'track-host',
  speakerName = 'گوینده',
): PersianWordToken[] {
  const out: PersianWordToken[] = [];
  for (let idx = 0; idx < input.length; idx++) {
    const item = input[idx];
    const rawText = (item.word ?? item.text ?? '').trim();
    if (!rawText) continue;
    const startSec =
      typeof item.startSec === 'number'
        ? item.startSec
        : typeof item.startMs === 'number'
          ? item.startMs / 1000
          : idx * 0.4;
    const endSec =
      typeof item.endSec === 'number'
        ? item.endSec
        : typeof item.endMs === 'number'
          ? item.endMs / 1000
          : startSec + 0.35;
    const safeStart = Math.max(0, startSec);
    const safeEnd = Math.max(safeStart + 0.04, endSec);
    out.push({
      id: `tok-comp-${idx}-${Math.round(safeStart * 1000)}`,
      trackId,
      speakerName,
      originalText: rawText,
      normalizedText: normalizePersianText(rawText),
      displayText: rawText,
      range: {
        startFlicks: secondsToFlicks(safeStart),
        endFlicks: secondsToFlicks(safeEnd),
      },
      confidence: typeof item.confidence === 'number' ? item.confidence : 0.9,
      confidenceAvailable: typeof item.confidence === 'number',
      alignmentSource: 'ASR',
    });
  }
  return out;
}

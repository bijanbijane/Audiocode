import type { PersianWordToken } from '../contracts/v1_2';
import { secondsToFlicks } from '../engine/timebase';
import type { CompanionTranscriptionSegment } from '../host-bridge/companion/CompanionWebClient';

export interface SpeakerTokenLike {
  speakerName?: string | null;
}

/**
 * Returns the formatted speaker prefix (`"<name>:"`) only at the start of a
 * speaker turn (first token or when the speaker changes from the previous token).
 * Consecutive tokens spoken by the same speaker return an empty string.
 */
export function resolveSpeakerTurnLabel(
  tokens: ReadonlyArray<SpeakerTokenLike>,
  index: number,
): string {
  if (index < 0 || index >= tokens.length) return '';
  const currentSpeaker = (tokens[index]?.speakerName ?? '').trim();
  if (currentSpeaker.length === 0) return '';
  if (index === 0) return `${currentSpeaker}:`;
  const previousSpeaker = (tokens[index - 1]?.speakerName ?? '').trim();
  return previousSpeaker !== currentSpeaker ? `${currentSpeaker}:` : '';
}

function normalizeWordForOverlapMatch(word: string): string {
  return word
    .trim()
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u200c\s.,،؛؟!?:«»"'()[\]-]+/g, '')
    .toLowerCase();
}

/** Fold Arabic Yeh/Kaf for normalized display without stripping ZWNJ content. */
function foldPersianLetters(word: string): string {
  return word.replace(/ي/g, 'ی').replace(/ى/g, 'ی').replace(/ك/g, 'ک');
}

/** Extended segment input that preserves raw vs normalized surfaces distinctly. */
export interface CompanionTranscriptSegmentInput
  extends Omit<CompanionTranscriptionSegment, 'text' | 'words'> {
  readonly text?: string;
  readonly rawText?: string;
  readonly normalizedText?: string;
  readonly words: ReadonlyArray<{
    readonly word: string;
    readonly normalizedWord?: string;
    readonly startSec: number;
    readonly endSec: number;
    readonly confidence?: number | null;
  }>;
}

interface RawTimedWord {
  rawWord: string;
  normalizedWord: string;
  startSec: number;
  endSec: number;
  alignmentSource: 'ASR' | 'Estimated';
  timingValid: boolean;
  alignmentGranularity?: PersianWordToken['alignmentGranularity'];
  alignmentPrecision?: PersianWordToken['alignmentPrecision'];
  confidence: number | null;
}

/**
 * Converts Local Companion ASR segments into canonical PersianWordToken[] objects,
 * deduplicating overlapping words emitted across >25s chunk seams.
 *
 * AC-15-001 — segment-only proportional splits are Estimated (never AcousticSnap), timingValid=false.
 * AC-15-004 — clipped/zero spans stay timingValid=false; no invented 40ms ASR duration.
 * AC-15-018 — rawWord and normalizedWord stay distinct; originalText is never derived from normalizedWord.
 */
export function buildCompanionTranscriptTokens(params: {
  readonly segments: ReadonlyArray<CompanionTranscriptSegmentInput | CompanionTranscriptionSegment>;
  readonly trackId: string;
  readonly speakerName: string;
}): PersianWordToken[] {
  const speaker = params.speakerName.trim() || 'گوینده ۱';
  const collected: RawTimedWord[] = [];

  for (const seg of params.segments) {
    const segWords: RawTimedWord[] = [];
    const extended = seg as CompanionTranscriptSegmentInput;
    const rawSegText = (extended.rawText ?? extended.text ?? '').trim();
    const normSegText = (extended.normalizedText ?? '').trim();

    if (seg.words && seg.words.length > 0) {
      for (const w of seg.words) {
        const rawClean = w.word.trim();
        if (!rawClean) continue;
        const explicitNorm =
          typeof (w as { normalizedWord?: string }).normalizedWord === 'string'
            ? (w as { normalizedWord?: string }).normalizedWord!.trim()
            : '';
        const normClean = explicitNorm.length > 0 ? explicitNorm : foldPersianLetters(rawClean);
        const startSec = Number.isFinite(w.startSec) ? Math.max(0, w.startSec) : Math.max(0, seg.startSec);
        const rawEnd = Number.isFinite(w.endSec) ? w.endSec : Number.NaN;
        // Do not invent a 40ms (or any) min-duration for clipped/missing spans.
        const timingValid = Number.isFinite(rawEnd) && rawEnd > startSec;
        const endSec = timingValid ? rawEnd : Number.isFinite(rawEnd) ? rawEnd : startSec;
        const confidence =
          typeof (w as { confidence?: number | null }).confidence === 'number' &&
          Number.isFinite((w as { confidence?: number | null }).confidence as number)
            ? ((w as { confidence?: number | null }).confidence as number)
            : null;
        segWords.push({
          rawWord: rawClean,
          normalizedWord: normClean,
          startSec,
          endSec,
          alignmentSource: 'ASR',
          timingValid,
          alignmentGranularity: timingValid ? 'WORD_LEVEL' : 'TIMING_UNAVAILABLE',
          alignmentPrecision: timingValid ? 'model_timestamps' : 'missing',
          confidence,
        });
      }
    } else if (rawSegText.length > 0) {
      // Segment-only: Estimated, never AcousticSnap.
      const splitRaw = rawSegText.split(/\s+/).filter(Boolean);
      const splitNorm = normSegText.length > 0 ? normSegText.split(/\s+/).filter(Boolean) : [];
      const segStart = Number.isFinite(seg.startSec) ? Math.max(0, seg.startSec) : 0;
      const segEnd = Number.isFinite(seg.endSec) ? Math.max(segStart, seg.endSec) : segStart;
      const step = splitRaw.length > 0 ? (segEnd - segStart) / splitRaw.length : 0;
      splitRaw.forEach((word, idx) => {
        const ws = segStart + idx * step;
        const we = ws + step;
        const normWord =
          splitNorm.length === splitRaw.length
            ? splitNorm[idx]
            : foldPersianLetters(word);
        segWords.push({
          rawWord: word,
          normalizedWord: normWord,
          startSec: ws,
          endSec: we,
          alignmentSource: 'Estimated',
          timingValid: false,
          alignmentGranularity: 'SEGMENT_LEVEL',
          alignmentPrecision: 'distributed_segment',
          confidence: null,
        });
      });
    }

    if (segWords.length === 0) continue;

    // Deduplicate overlapping words at chunk seam (supports 7+ word overlaps)
    let skipPrefixCount = 0;
    if (collected.length > 0) {
      const prevEndSec = collected[collected.length - 1].endSec;
      const firstNewStartSec = segWords[0].startSec;
      if (firstNewStartSec <= prevEndSec + 0.5) {
        const maxWindow = Math.min(collected.length, segWords.length);
        for (let k = maxWindow; k >= 1; k--) {
          let allMatch = true;
          for (let j = 0; j < k; j++) {
            const prevNorm = normalizeWordForOverlapMatch(collected[collected.length - k + j].rawWord);
            const nextNorm = normalizeWordForOverlapMatch(segWords[j].rawWord);
            if (!prevNorm || prevNorm !== nextNorm) {
              allMatch = false;
              break;
            }
          }
          if (allMatch) {
            skipPrefixCount = k;
            break;
          }
        }
      }
    }

    for (let i = skipPrefixCount; i < segWords.length; i++) {
      collected.push(segWords[i]);
    }
  }

  return collected.map((item, idx) => {
    const startF = secondsToFlicks(item.startSec);
    // Never invent a 40ms floor for clipped/zero/negative source spans.
    const endF = item.timingValid ? secondsToFlicks(item.endSec) : secondsToFlicks(item.endSec);
    const safeEndF = endF >= startF ? endF : startF;
    return {
      id: `tok_local_${idx}`,
      trackId: params.trackId,
      speakerName: speaker,
      originalText: item.rawWord,
      normalizedText: item.normalizedWord,
      displayText: item.normalizedWord || item.rawWord,
      range: {
        startFlicks: startF,
        endFlicks: safeEndF,
      },
      confidence: item.confidence ?? 0,
      confidenceAvailable: item.confidence !== null,
      timingValid: item.timingValid,
      alignmentSource: item.alignmentSource,
      alignmentGranularity: item.alignmentGranularity,
      alignmentPrecision: item.alignmentPrecision,
      detectedLanguage: /[A-Za-z]/.test(item.rawWord) ? 'EN' : 'FA',
    };
  });
}

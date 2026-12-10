/**
 * AC-07-009: separate raw chunk segments from canonical (overlap-deduped) segments
 * so join(canonical.text) === rawText exactly.
 */

export interface RawChunkSegmentView {
  readonly id: string;
  readonly index: number;
  readonly startSec: number;
  readonly endSec: number;
  readonly text: string;
  readonly role: 'raw_chunk';
}

export interface CanonicalSegmentView {
  readonly id: string;
  readonly index: number;
  readonly startSec: number;
  readonly endSec: number;
  readonly text: string;
  readonly role: 'canonical';
  readonly seamTrimmedPrefixWords: number;
}

export interface CanonicalAssemblyResult {
  readonly rawText: string;
  readonly rawChunkSegments: readonly RawChunkSegmentView[];
  readonly canonicalSegments: readonly CanonicalSegmentView[];
  readonly seamMap: ReadonlyArray<{
    readonly segmentIndex: number;
    readonly trimmedPrefixWords: number;
  }>;
}

function tokenize(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean);
}

export function assembleCanonicalSegments(
  chunks: ReadonlyArray<{
    readonly id: string;
    readonly index: number;
    readonly startSec: number;
    readonly endSec: number;
    readonly text: string;
  }>,
): CanonicalAssemblyResult {
  const rawChunkSegments: RawChunkSegmentView[] = chunks.map((c) => ({
    id: c.id,
    index: c.index,
    startSec: c.startSec,
    endSec: c.endSec,
    text: c.text,
    role: 'raw_chunk' as const,
  }));

  const canonicalSegments: CanonicalSegmentView[] = [];
  const seamMap: Array<{ segmentIndex: number; trimmedPrefixWords: number }> = [];
  const stitchedWords: string[] = [];

  for (let i = 0; i < chunks.length; i++) {
    const words = tokenize(chunks[i].text);
    let matchedOverlap = 0;
    if (i > 0 && words.length > 0) {
      const maxK = Math.min(4, stitchedWords.length, words.length);
      for (let k = maxK; k >= 1; k--) {
        const tail = stitchedWords.slice(stitchedWords.length - k).join(' ');
        const head = words.slice(0, k).join(' ');
        if (tail === head) {
          matchedOverlap = k;
          break;
        }
      }
    }
    const kept = words.slice(matchedOverlap);
    stitchedWords.push(...kept);
    seamMap.push({ segmentIndex: i, trimmedPrefixWords: matchedOverlap });
    canonicalSegments.push({
      id: `canon_${chunks[i].id}`,
      index: i,
      startSec: chunks[i].startSec,
      endSec: chunks[i].endSec,
      text: kept.join(' ').trim(),
      role: 'canonical',
      seamTrimmedPrefixWords: matchedOverlap,
    });
  }

  const rawText = stitchedWords.join(' ').trim();
  return { rawText, rawChunkSegments, canonicalSegments, seamMap };
}

export function joinCanonicalSegmentText(
  canonicalSegments: ReadonlyArray<{ readonly text: string }>,
): string {
  return canonicalSegments
    .map((s) => s.text.trim())
    .filter(Boolean)
    .join(' ')
    .trim();
}

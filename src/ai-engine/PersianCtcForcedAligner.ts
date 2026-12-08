import { Flicks, TimeMath, TimeRange } from '../contracts/timebase.contract';

export type CtcAlignmentItemStatus = 'ALIGNED' | 'DEGRADED' | 'UNALIGNED';

export interface AlignedCharacterSpan {
  readonly char: string;
  readonly wordIndex: number;
  readonly startFrame: number;
  readonly endFrame: number;
  readonly acousticScore: number;
  readonly aligned: boolean;
}

export interface ForcedAlignedWord {
  readonly wordId: string;
  readonly wordText: string;
  readonly alignedRange: TimeRange;
  readonly acousticConfidence: number;
  readonly aligned: boolean;
  readonly alignmentStatus: CtcAlignmentItemStatus;
  readonly oovCharacters: readonly string[];
}

export interface ForcedAlignmentResult {
  readonly words: ForcedAlignedWord[];
  readonly characterSpans: AlignedCharacterSpan[];
  readonly terminalReached: boolean;
  readonly unalignedWordIds: readonly string[];
}

const IGNORED_ALIGNMENT_CHARS = new Set([
  '\u200c', // ZWNJ (preserved in wordText, ignored for character acoustic state mapping)
  '\u200b', // Zero-Width Space (often pasted from editors)
  '\u200d', // ZWJ
  '\ufeff', // UTF-8 BOM / ZWNBSP
  '\u0640', // Tatweel / Kashida
  '\u200e',
  '\u200f',
  '\u202a',
  '\u202b',
  '\u202c',
  '\u202d',
  '\u202e',
  '\u2066',
  '\u2067',
  '\u2068',
  '\u2069',
]);

const DIACRITIC_RE = /[\u064B-\u065F\u0670]/;

function lookupVocabIdForPersianChar(
  ch: string,
  charToVocabId: ReadonlyMap<string, number>,
  blankTokenId: number,
): number | undefined {
  const direct = charToVocabId.get(ch);
  if (direct !== undefined && direct !== blankTokenId) {
    return direct;
  }

  // Reversible fallback mapping for Arabic variants -> Persian canonical letters
  let fallback: string | null = null;
  if (ch === '\u064A' || ch === '\u0649' || ch === '\u06D2') fallback = '\u06CC'; // ي / ى / ے -> ی
  else if (ch === '\u0643' || ch === '\u06AA') fallback = '\u06A9'; // ك / ک swash -> ک
  else if (ch === '\u0623' || ch === '\u0625') fallback = '\u0627'; // أ / إ -> ا
  else if (ch === '\u0629' || ch === '\u06C1' || ch === '\u06C3') fallback = '\u0647'; // ة / ہ / ۃ -> ه
  else if (ch === '\u06CC') fallback = '\u064A'; // tolerate vocab keyed with Arabic Yeh
  else if (ch === '\u06A9') fallback = '\u0643'; // tolerate vocab keyed with Arabic Kaf

  if (fallback) {
    const mapped = charToVocabId.get(fallback);
    if (mapped !== undefined && mapped !== blankTokenId) {
      return mapped;
    }
  }

  return undefined;
}

/**
 * Persian Log-Domain CTC Viterbi Forced Aligner (HAMTA Core Sub-module)
 * Keeps Forced Alignment strictly separate from open-vocabulary ASR so known Persian transcripts
 * (audiobooks, narration, scripted podcasts) snap to millisecond acoustic phoneme boundaries.
 * Enforces the CTC Blank Token (epsilon = 0) rule between identical adjacent characters (e.g. «تت» or «مم»).
 */
export class PersianCtcForcedAligner {
  private static readonly BLANK_TOKEN_ID = 0;

  /**
   * Aligns known Persian words against a T x V frame-level log-probability matrix using Log-Domain CTC Viterbi.
   */
  public static alignPersianWordsToAudio(
    logProbsPerFrame: readonly Float32Array[],
    charToVocabId: ReadonlyMap<string, number>,
    words: readonly { id: string; text: string }[],
    frameDurationSec = 0.02,
    chunkStartOffsetFlicks: Flicks = 0,
    blankTokenId = PersianCtcForcedAligner.BLANK_TOKEN_ID,
  ): ForcedAlignedWord[] {
    return this.alignPersianWordsAndCharacters(
      logProbsPerFrame,
      charToVocabId,
      words,
      frameDurationSec,
      chunkStartOffsetFlicks,
      blankTokenId,
    ).words;
  }

  /**
   * Normalizes a single CTC frame vector into valid log-probabilities `[-30, 0]`,
   * applying numerically stable log-softmax if positive unnormalized logits (> 0.001) are detected,
   * while mapping non-finite entries to NEG_INF without throwing or inventing probability 1.0.
   */
  private static normalizeFrameToLogProbs(
    frame: Float32Array | undefined,
    negInf: number,
  ): Float32Array {
    if (!frame || frame.length === 0) {
      return new Float32Array(0);
    }
    let hasPositiveLogits = false;
    let maxFinite = -Infinity;
    for (let i = 0; i < frame.length; i++) {
      const v = frame[i];
      if (Number.isFinite(v)) {
        if (v > 0.001) hasPositiveLogits = true;
        if (v > maxFinite) maxFinite = v;
      }
    }

    const out = new Float32Array(frame.length);
    if (!Number.isFinite(maxFinite)) {
      out.fill(negInf);
      return out;
    }

    if (hasPositiveLogits) {
      let sumExp = 0;
      for (let i = 0; i < frame.length; i++) {
        const v = frame[i];
        if (Number.isFinite(v)) {
          sumExp += Math.exp(v - maxFinite);
        }
      }
      const logZ = maxFinite + Math.log(Math.max(sumExp, 1e-12));
      for (let i = 0; i < frame.length; i++) {
        const v = frame[i];
        out[i] = Number.isFinite(v) ? Math.max(negInf, Math.min(0, v - logZ)) : negInf;
      }
      return out;
    }

    for (let i = 0; i < frame.length; i++) {
      const v = frame[i];
      out[i] = Number.isFinite(v) ? Math.max(negInf, Math.min(0, v)) : negInf;
    }
    return out;
  }

  /**
   * Full CTC Viterbi alignment returning both word-level Flicks ranges and character-level frame spans,
   * including explicit detection of unaligned / OOV / unreachable alignments without fabricating confidence.
   */
  public static alignPersianWordsAndCharacters(
    logProbsPerFrame: readonly Float32Array[],
    charToVocabId: ReadonlyMap<string, number>,
    words: readonly { id: string; text: string }[],
    frameDurationSec = 0.02,
    chunkStartOffsetFlicks: Flicks = 0,
    blankTokenId = PersianCtcForcedAligner.BLANK_TOKEN_ID,
  ): ForcedAlignmentResult {
    const numFrames = logProbsPerFrame.length;
    if (
      numFrames === 0 ||
      words.length === 0 ||
      !Number.isFinite(frameDurationSec) ||
      frameDurationSec <= 0
    ) {
      return {
        words: [],
        characterSpans: [],
        terminalReached: false,
        unalignedWordIds: words.map((w) => w.id),
      };
    }
    const safeOffsetFlicks: Flicks =
      Number.isFinite(chunkStartOffsetFlicks) ? Math.round(chunkStartOffsetFlicks) : 0;
    const resolvedBlankId =
      Number.isInteger(blankTokenId) && blankTokenId >= 0
        ? blankTokenId
        : this.BLANK_TOKEN_ID;

    // 1. Flatten characters while preserving original surface text & tracking OOV / ZWNJ handling
    const flatChars: { char: string; vocabId: number; wordIndex: number }[] = [];
    const wordMappedCount = new Int32Array(words.length);
    const wordOovChars: string[][] = words.map(() => []);

    words.forEach((w, wIdx) => {
      const clean = w.text.trim();
      for (const ch of clean) {
        if (IGNORED_ALIGNMENT_CHARS.has(ch) || DIACRITIC_RE.test(ch) || /\s/.test(ch)) {
          continue;
        }
        const vocabId = lookupVocabIdForPersianChar(ch, charToVocabId, resolvedBlankId);
        if (vocabId !== undefined) {
          flatChars.push({ char: ch, vocabId, wordIndex: wIdx });
          wordMappedCount[wIdx]++;
        } else {
          wordOovChars[wIdx].push(ch);
        }
      }
    });

    const L = flatChars.length;
    if (L === 0) {
      const unalignedWords: ForcedAlignedWord[] = words.map((w, idx) => ({
        wordId: w.id,
        wordText: w.text,
        alignedRange: { start: safeOffsetFlicks, end: safeOffsetFlicks },
        acousticConfidence: 0,
        aligned: false,
        alignmentStatus: 'UNALIGNED',
        oovCharacters: wordOovChars[idx],
      }));
      return {
        words: unalignedWords,
        characterSpans: [],
        terminalReached: false,
        unalignedWordIds: words.map((w) => w.id),
      };
    }

    // 2. Expand target sequence with Blank Tokens (epsilon): S' = [ε, c_0, ε, c_1, ε, ..., c_{L-1}, ε]
    const numStates = 2 * L + 1;
    const stateVocabIds = new Int32Array(numStates);
    for (let s = 0; s < numStates; s++) {
      stateVocabIds[s] =
        s % 2 === 0 ? resolvedBlankId : flatChars[(s - 1) >> 1].vocabId;
    }

    const NEG_INF = -1e30;
    const normalizedFrames: Float32Array[] = logProbsPerFrame.map((frame) =>
      this.normalizeFrameToLogProbs(frame, NEG_INF),
    );
    const readSafeLogProb = (frameProbs: Float32Array | undefined, vocabId: number): number => {
      if (!frameProbs || vocabId < 0 || vocabId >= frameProbs.length) return NEG_INF;
      const v = frameProbs[vocabId];
      return Number.isFinite(v) ? v : NEG_INF;
    };

    let prevScore = new Float64Array(numStates).fill(NEG_INF);
    let currScore = new Float64Array(numStates).fill(NEG_INF);
    const backPointers = new Int32Array(numFrames * numStates);

    // Frame t = 0: only initial Blank (s=0) or first character (s=1) are legal CTC entry states
    prevScore[0] = readSafeLogProb(normalizedFrames[0], stateVocabIds[0]);
    if (numStates > 1) {
      prevScore[1] = readSafeLogProb(normalizedFrames[0], stateVocabIds[1]);
    }

    // 3. Forward Viterbi Trellis Pass
    for (let t = 1; t < numFrames; t++) {
      currScore.fill(NEG_INF);
      const frameProbs = normalizedFrames[t];
      const rowOffset = t * numStates;

      for (let s = 0; s < numStates; s++) {
        let bestPrevScore = prevScore[s];
        let bestPrevState = s;

        if (s >= 1 && prevScore[s - 1] > bestPrevScore) {
          bestPrevScore = prevScore[s - 1];
          bestPrevState = s - 1;
        }

        // Skip-blank transition s - 2 -> s ONLY when s is non-blank AND differs from previous char
        // (Guarantees repeated letters like «تت» or «مم» must traverse an intervening Blank token)
        if (
          s >= 2 &&
          s % 2 === 1 &&
          stateVocabIds[s] !== stateVocabIds[s - 2] &&
          prevScore[s - 2] > bestPrevScore
        ) {
          bestPrevScore = prevScore[s - 2];
          bestPrevState = s - 2;
        }

        const emissionLogProb = readSafeLogProb(frameProbs, stateVocabIds[s]);
        currScore[s] =
          bestPrevScore <= NEG_INF / 2 || emissionLogProb <= NEG_INF / 2
            ? NEG_INF
            : bestPrevScore + emissionLogProb;
        backPointers[rowOffset + s] = bestPrevState;
      }

      const temp = prevScore;
      prevScore = currScore;
      currScore = temp;
    }

    // 4. Backtracking from best legal terminal state (final character or trailing Blank)
    let bestEndState = numStates - 1;
    if (numStates >= 2 && prevScore[numStates - 2] > prevScore[numStates - 1]) {
      bestEndState = numStates - 2;
    }
    const terminalReached = prevScore[bestEndState] > NEG_INF / 2;
    if (!terminalReached) {
      // Fallback for overly short / corrupted frame sequences: pick highest-scoring reachable state
      // while recording terminalReached = false so callers know alignment is incomplete/unreliable.
      let bestScore = NEG_INF;
      bestEndState = 0;
      for (let s = 0; s < numStates; s++) {
        if (prevScore[s] > bestScore) {
          bestScore = prevScore[s];
          bestEndState = s;
        }
      }
    }

    const bestStatePerFrame = new Int32Array(numFrames);
    let curS = bestEndState;
    for (let t = numFrames - 1; t >= 0; t--) {
      bestStatePerFrame[t] = curS;
      curS = backPointers[t * numStates + curS];
    }

    // 5. Aggregate frame spans per character & per word into Flicks
    const charStartFrame = new Int32Array(L).fill(numFrames);
    const charEndFrame = new Int32Array(L).fill(0);
    const charProbSum = new Float64Array(L);
    const charFrameCount = new Int32Array(L);

    const wordStartFrame = new Int32Array(words.length).fill(numFrames);
    const wordEndFrame = new Int32Array(words.length).fill(0);
    const wordProbSum = new Float64Array(words.length);
    const wordFrameCounts = new Int32Array(words.length);

    for (let t = 0; t < numFrames; t++) {
      const s = bestStatePerFrame[t];
      if (s % 2 === 1) {
        const charIdx = (s - 1) >> 1;
        const wIdx = flatChars[charIdx].wordIndex;
        const vocabId = stateVocabIds[s];
        const normLogP = vocabId >= 0 && vocabId < normalizedFrames[t].length
          ? normalizedFrames[t][vocabId]
          : NEG_INF;
        const hasFiniteLogP = Number.isFinite(normLogP) && normLogP > NEG_INF / 2;
        const prob = hasFiniteLogP ? Math.exp(Math.max(-20, Math.min(0, normLogP))) : 0;

        if (t < charStartFrame[charIdx]) charStartFrame[charIdx] = t;
        if (t + 1 > charEndFrame[charIdx]) charEndFrame[charIdx] = t + 1;
        charProbSum[charIdx] += prob;
        charFrameCount[charIdx]++;

        if (t < wordStartFrame[wIdx]) wordStartFrame[wIdx] = t;
        if (t + 1 > wordEndFrame[wIdx]) wordEndFrame[wIdx] = t + 1;
        wordProbSum[wIdx] += prob;
        wordFrameCounts[wIdx]++;
      }
    }

    const characterSpans: AlignedCharacterSpan[] = flatChars.map((fc, idx) => {
      const count = charFrameCount[idx];
      const aligned = count > 0;
      const startF = aligned ? charStartFrame[idx] : 0;
      const endF = aligned && charEndFrame[idx] > startF ? charEndFrame[idx] : startF;
      const acousticScore = aligned ? Math.min(0.99, charProbSum[idx] / count) : 0;
      return {
        char: fc.char,
        wordIndex: fc.wordIndex,
        startFrame: startF,
        endFrame: endF,
        acousticScore: Number(acousticScore.toFixed(3)),
        aligned,
      };
    });

    let lastResolvedEndFrame = 0;
    const unalignedWordIds: string[] = [];
    const alignedWords: ForcedAlignedWord[] = words.map((w, idx) => {
      const count = wordFrameCounts[idx];
      const hasMappedChars = wordMappedCount[idx] > 0;
      const oov = wordOovChars[idx];
      const wordHasFrames = count > 0 && hasMappedChars && wordStartFrame[idx] < numFrames;

      const sFrame = wordHasFrames
        ? Math.max(lastResolvedEndFrame, wordStartFrame[idx])
        : lastResolvedEndFrame;
      const eFrame = wordHasFrames
        ? Math.max(sFrame + 1, wordEndFrame[idx])
        : lastResolvedEndFrame;
      lastResolvedEndFrame = eFrame;

      const startFlicks =
        safeOffsetFlicks + TimeMath.secondsToFlicks(sFrame * frameDurationSec);
      const endFlicks =
        safeOffsetFlicks + TimeMath.secondsToFlicks(eFrame * frameDurationSec);

      const confidence = wordHasFrames ? Math.min(0.99, wordProbSum[idx] / count) : 0;
      let alignmentStatus: CtcAlignmentItemStatus = 'UNALIGNED';
      if (wordHasFrames) {
        alignmentStatus = terminalReached && oov.length === 0 ? 'ALIGNED' : 'DEGRADED';
      } else {
        unalignedWordIds.push(w.id);
      }

      return {
        wordId: w.id,
        wordText: w.text,
        alignedRange: { start: startFlicks, end: Math.max(startFlicks, endFlicks) },
        acousticConfidence: Number(confidence.toFixed(2)),
        aligned: wordHasFrames,
        alignmentStatus,
        oovCharacters: oov,
      };
    });

    return {
      words: alignedWords,
      characterSpans,
      terminalReached,
      unalignedWordIds,
    };
  }
}

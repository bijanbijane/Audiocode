import { normalizePersianTextDeterministic } from './ShahabContracts.ts';

export interface PersianLexicalBuildInput {
  readonly originalUserText: string;
  readonly vocab: readonly string[];
}

export interface PersianLexicalRepresentation {
  readonly originalUserText: string;
  readonly normalizedText: string;
  readonly tokenizableByModel: boolean;
  readonly modelTokenizerIds: readonly number[];
  readonly tokens: readonly string[];
  readonly unmappedWords: readonly string[];
}

/**
 * Maps Persian/multilingual surface terms deterministically into an active
 * SentencePiece/BPE token ID sequence from `tokens.txt` without hallucinating
 * IDs outside the loaded model vocabulary.
 */
export function buildPersianLexicalRepresentation(
  input: PersianLexicalBuildInput,
): PersianLexicalRepresentation {
  const normalizedText = normalizePersianTextDeterministic(input.originalUserText).normalized;
  if (!normalizedText || input.vocab.length === 0) {
    return {
      originalUserText: input.originalUserText,
      normalizedText,
      tokenizableByModel: false,
      modelTokenizerIds: [],
      tokens: [],
      unmappedWords: normalizedText ? normalizedText.split(/\s+/).filter(Boolean) : [],
    };
  }

  const tokenToId = new Map<string, number>();
  let maxTokenLen = 1;
  for (let id = 0; id < input.vocab.length; id++) {
    const piece = input.vocab[id];
    if (!piece) continue;
    if (!tokenToId.has(piece)) {
      tokenToId.set(piece, id);
      if (piece.length > maxTokenLen) {
        maxTokenLen = piece.length;
      }
    }
  }

  const words = normalizedText.split(/\s+/).filter(Boolean);
  const modelTokenizerIds: number[] = [];
  const tokens: string[] = [];
  const unmappedWords: string[] = [];

  for (const word of words) {
    const spWord = `\u2581${word}`;
    let pos = 0;
    const wordIds: number[] = [];
    const wordPieces: string[] = [];
    let mappedWholeWord = true;

    while (pos < spWord.length) {
      let matchedPiece: string | null = null;
      let matchedId = -1;
      const limit = Math.min(spWord.length, pos + maxTokenLen);
      for (let end = limit; end > pos; end--) {
        const candidate = spWord.slice(pos, end);
        const found = tokenToId.get(candidate);
        if (found !== undefined && found > 0) {
          matchedPiece = candidate;
          matchedId = found;
          break;
        }
      }

      if (matchedPiece === null) {
        // Fallback when model uses plain word without leading SentencePiece underscore on pos === 0
        if (pos === 0 && spWord[0] === '\u2581') {
          pos = 1;
          continue;
        }
        mappedWholeWord = false;
        break;
      }

      wordPieces.push(matchedPiece);
      wordIds.push(matchedId);
      pos += matchedPiece.length;
    }

    if (mappedWholeWord && wordIds.length > 0) {
      modelTokenizerIds.push(...wordIds);
      tokens.push(...wordPieces);
    } else {
      unmappedWords.push(word);
    }
  }

  return {
    originalUserText: input.originalUserText,
    normalizedText,
    tokenizableByModel: modelTokenizerIds.length > 0 && unmappedWords.length === 0,
    modelTokenizerIds,
    tokens,
    unmappedWords,
  };
}

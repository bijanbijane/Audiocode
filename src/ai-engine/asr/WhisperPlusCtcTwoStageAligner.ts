import { OrtRuntimeProvider, OrtSessionLike } from './UnifiedOnnxPersianAsrEngine';
import { PersianCtcForcedAligner } from '../PersianCtcForcedAligner';
import { PersianNumeralAndCurrencyNormalizer } from '../PersianNumeralAndCurrencyNormalizer';
import { PersianTextNormalizer, TimedPersianToken } from '../PersianTextNormalizer';
import { TimeMath } from '../../contracts/timebase.contract';

export interface CoarseWhisperSegment {
  readonly segmentId: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly rawTextFa: string;
  readonly avgConfidence: number;
}

/**
 * HAMTA Two-Stage Whisper + CTC Forced Re-Alignment Pipeline (Section 119)
 * Combines conversational Persian ASR transcript output with 20ms CTC Viterbi phoneme-level alignment,
 * including automatic number verbalization (e.g., ۱۴۰۵ -> هزار و چهارصد و پنج) prior to acoustic alignment.
 */
export class WhisperPlusCtcTwoStageAligner {
  private ctcAcousticSession: OrtSessionLike | null = null;

  constructor(
    private readonly ortProvider: OrtRuntimeProvider,
    private readonly charToVocabId: ReadonlyMap<string, number>,
    private readonly ctcFrameDurationSec: number = 0.02, // 20ms in Wav2Vec2-CTC
  ) {}

  public async loadCtcAlignerModel(
    modelBytesOrPath: Uint8Array | string,
    executionProviders: ('webgpu' | 'wasm' | 'cuda' | 'cpu')[],
  ): Promise<void> {
    this.ctcAcousticSession = await this.ortProvider.createSession(
      modelBytesOrPath,
      executionProviders,
    );
  }

  public async unloadModel(): Promise<void> {
    if (this.ctcAcousticSession?.release) await this.ctcAcousticSession.release();
    this.ctcAcousticSession = null;
  }

  /**
   * Re-align coarse Whisper segments onto 16kHz audio using CTC Viterbi Forced Alignment.
   * Uses explicit wordId correlation (never positional indexing) and refuses to fabricate
   * segment-wide spans when sub-words fail alignment.
   */
  public async reAlignWhisperSegments(
    pcm16kMono: Float32Array,
    whisperSegments: CoarseWhisperSegment[],
  ): Promise<TimedPersianToken[]> {
    if (!this.ctcAcousticSession) {
      throw new Error('CTC_ALIGNER_SESSION_NOT_LOADED');
    }

    const sr = 16000;
    const safetyMarginSamples = Math.floor(sr * 0.25); // ±250ms safety margin around Whisper segment
    const allAlignedTokens: TimedPersianToken[] = [];

    for (const seg of whisperSegments) {
      const segStartSample = Math.max(
        0,
        Math.floor(seg.startSec * sr) - safetyMarginSamples,
      );
      const segEndSample = Math.min(
        pcm16kMono.length,
        Math.ceil(seg.endSec * sr) + safetyMarginSamples,
      );
      if (segEndSample - segStartSample < 800) continue;

      const audioSlice = pcm16kMono.subarray(segStartSample, segEndSample);

      // 1. Expand numerals to spoken Persian words for acoustic alignment without mutating final display text
      const originalDisplayWords = seg.rawTextFa.trim().split(/\s+/).filter(Boolean);
      if (originalDisplayWords.length === 0) continue;

      const verbalizedWordsForViterbi: {
        id: string;
        text: string;
        parentWordIdx: number;
      }[] = [];

      originalDisplayWords.forEach((origW, wIdx) => {
        const cleanDigits = origW.replace(/[۰-۹]/g, (d) =>
          String.fromCharCode(d.charCodeAt(0) - 1728),
        );

        if (/^\d{1,9}$/.test(cleanDigits)) {
          const spoken = PersianNumeralAndCurrencyNormalizer.numberToPersianSpokenWords(
            parseInt(cleanDigits, 10),
          );
          const subWords = spoken.split(/\s+/).filter(Boolean);
          subWords.forEach((sw, swIdx) => {
            verbalizedWordsForViterbi.push({
              id: `${seg.segmentId}_w${wIdx}_s${swIdx}`,
              text: PersianTextNormalizer.normalizeTokenText(sw),
              parentWordIdx: wIdx,
            });
          });
        } else {
          const norm = PersianTextNormalizer.normalizeTokenText(origW).replace(
            /[،؛.!؟«»"()\-:]/g,
            '',
          );
          if (norm.length > 0) {
            verbalizedWordsForViterbi.push({
              id: `${seg.segmentId}_w${wIdx}`,
              text: norm,
              parentWordIdx: wIdx,
            });
          }
        }
      });

      if (verbalizedWordsForViterbi.length === 0) continue;

      // 2. Extract frame log-probability matrix from lightweight CTC encoder
      const logProbsPerFrame = await this.runCtcEncoderForLogProbs(audioSlice);
      if (logProbsPerFrame.length === 0) continue;

      const sliceOffsetFlicks = TimeMath.samplesToFlicks(segStartSample, sr);

      // 3. Run CTC Viterbi Forced Alignment over the Persian character sequence
      const alignedSubWords = PersianCtcForcedAligner.alignPersianWordsToAudio(
        logProbsPerFrame,
        this.charToVocabId,
        verbalizedWordsForViterbi,
        this.ctcFrameDurationSec,
        sliceOffsetFlicks,
      );

      // 4. Aggregate expanded subword spans back onto the parent Whisper tokens using explicit wordId lookup
      const subWordById = new Map(verbalizedWordsForViterbi.map((item) => [item.id, item]));
      const groupedByParent = new Map<
        number,
        { start: number; end: number; confSum: number; count: number }
      >();

      for (const aw of alignedSubWords) {
        if (!aw.aligned || aw.alignmentStatus === 'UNALIGNED') {
          continue;
        }
        const meta = subWordById.get(aw.wordId);
        if (!meta) continue;
        const pIdx = meta.parentWordIdx;
        const prev = groupedByParent.get(pIdx);
        if (!prev) {
          groupedByParent.set(pIdx, {
            start: aw.alignedRange.start,
            end: aw.alignedRange.end,
            confSum: aw.acousticConfidence,
            count: 1,
          });
        } else {
          prev.start = Math.min(prev.start, aw.alignedRange.start);
          prev.end = Math.max(prev.end, aw.alignedRange.end);
          prev.confSum += aw.acousticConfidence;
          prev.count++;
        }
      }

      // 5. Build chronological three-layer tokens without fabricating segment-wide timestamps for unaligned words
      let lastCursorFlicks = TimeMath.secondsToFlicks(Math.max(0, seg.startSec));
      for (let wIdx = 0; wIdx < originalDisplayWords.length; wIdx++) {
        const origText = originalDisplayWords[wIdx];
        const grp = groupedByParent.get(wIdx);
        if (grp && grp.end > grp.start) {
          const monotonicStart = Math.max(lastCursorFlicks, grp.start);
          const monotonicEnd = Math.max(monotonicStart, grp.end);
          lastCursorFlicks = monotonicEnd;
          allAlignedTokens.push(
            PersianTextNormalizer.createToken({
              tokenId: `${seg.segmentId}_aligned_${wIdx}`,
              trackId: 'track-1',
              originalText: origText,
              startFlicks: monotonicStart,
              endFlicks: monotonicEnd,
              confidence: Number((grp.confSum / grp.count).toFixed(2)),
              alignmentPrecision: 'ctc_frame_aligned',
              timingValid: monotonicEnd > monotonicStart,
            }),
          );
        } else {
          // Honest unaligned token: preserve verbatim order & mark timingValid = false instead of
          // assigning seg.startSec..seg.endSec and seg.avgConfidence across unrelated words.
          allAlignedTokens.push(
            PersianTextNormalizer.createToken({
              tokenId: `${seg.segmentId}_aligned_${wIdx}`,
              trackId: 'track-1',
              originalText: origText,
              startFlicks: lastCursorFlicks,
              endFlicks: lastCursorFlicks,
              confidence: 0,
              alignmentPrecision: 'missing',
              timingValid: false,
            }),
          );
        }
      }
    }

    return allAlignedTokens;
  }

  private async runCtcEncoderForLogProbs(
    pcm16kSlice: Float32Array,
  ): Promise<Float32Array[]> {
    if (!this.ctcAcousticSession) return [];

    const inputTensor = this.ortProvider.createTensor('float32', pcm16kSlice, [
      1,
      pcm16kSlice.length,
    ]);

    const outputs = await this.ctcAcousticSession.run({ input_values: inputTensor });
    const logitsTensor = outputs['logits'] ?? Object.values(outputs)[0];
    if (!logitsTensor || !logitsTensor.dims || logitsTensor.dims.length < 3) {
      return [];
    }
    const [, numFrames, vocabSize] = logitsTensor.dims;
    if (!Number.isFinite(numFrames) || numFrames <= 0 || !Number.isFinite(vocabSize) || vocabSize <= 0) {
      return [];
    }
    const rawLogits = logitsTensor.data as Float32Array;
    if (!rawLogits || rawLogits.length < numFrames * vocabSize) {
      return [];
    }

    const logProbs: Float32Array[] = new Array(numFrames);
    for (let t = 0; t < numFrames; t++) {
      const offset = t * vocabSize;
      const frame = new Float32Array(vocabSize);

      let maxL = -Infinity;
      for (let v = 0; v < vocabSize; v++) {
        const val = rawLogits[offset + v];
        if (Number.isFinite(val) && val > maxL) maxL = val;
      }
      if (!Number.isFinite(maxL)) {
        frame.fill(-20);
        logProbs[t] = frame;
        continue;
      }
      let sumExp = 0;
      for (let v = 0; v < vocabSize; v++) {
        const val = rawLogits[offset + v];
        sumExp += Number.isFinite(val) ? Math.exp(val - maxL) : 0;
      }
      const logZ = maxL + Math.log(Math.max(sumExp, 1e-12));
      for (let v = 0; v < vocabSize; v++) {
        const val = rawLogits[offset + v];
        frame[v] = Number.isFinite(val) ? Math.max(-30, Math.min(0, val - logZ)) : -30;
      }
      logProbs[t] = frame;
    }

    return logProbs;
  }
}

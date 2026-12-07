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

export interface WhisperPlusCtcTensorContract {
  readonly inputKind?: 'WAVEFORM_INPUT_VALUES' | 'MEL_AUDIO_SIGNAL';
  readonly blankTokenId?: number;
}

/**
 * HAMTA Two-Stage Whisper + CTC Forced Re-Alignment Pipeline (Section 119)
 * Combines conversational Persian ASR transcript output with 20ms CTC Viterbi phoneme-level alignment,
 * including automatic number verbalization (e.g., ۱۴۰۵ -> هزار و چهارصد و پنج) prior to acoustic alignment.
 */
export class WhisperPlusCtcTwoStageAligner {
  private ctcAcousticSession: OrtSessionLike | null = null;
  private readonly inputKind: 'WAVEFORM_INPUT_VALUES' | 'MEL_AUDIO_SIGNAL';
  private readonly blankTokenId: number;

  constructor(
    private readonly ortProvider: OrtRuntimeProvider,
    private readonly charToVocabId: ReadonlyMap<string, number>,
    private readonly ctcFrameDurationSec: number = 0.02, // 20ms in Wav2Vec2-CTC
    options?: WhisperPlusCtcTensorContract,
  ) {
    this.inputKind = options?.inputKind ?? 'WAVEFORM_INPUT_VALUES';
    this.blankTokenId =
      typeof options?.blankTokenId === 'number' &&
      Number.isInteger(options.blankTokenId) &&
      options.blankTokenId >= 0
        ? options.blankTokenId
        : 0;
  }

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
   * Uses explicit wordId correlation (never positional indexing), preserves all segment tokens
   * with `timingValid = false` when unalignable, and maintains strict chronological monotonicity
   * across overlapping segment safety margins.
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
    let globalCursorFlicks = 0;

    const pushMissingSegmentTokens = (segmentId: string, words: readonly string[]) => {
      words.forEach((origText, wIdx) => {
        allAlignedTokens.push(
          PersianTextNormalizer.createToken({
            tokenId: `${segmentId}_aligned_${wIdx}`,
            trackId: 'track-1',
            originalText: origText,
            startFlicks: globalCursorFlicks,
            endFlicks: globalCursorFlicks,
            confidence: 0,
            alignmentPrecision: 'missing',
            timingValid: false,
          }),
        );
      });
    };

    for (const seg of whisperSegments) {
      const originalDisplayWords = seg.rawTextFa.trim().split(/\s+/).filter(Boolean);
      if (originalDisplayWords.length === 0) continue;

      if (
        !Number.isFinite(seg.startSec) ||
        !Number.isFinite(seg.endSec) ||
        seg.endSec < 0 ||
        seg.endSec < seg.startSec
      ) {
        pushMissingSegmentTokens(seg.segmentId, originalDisplayWords);
        continue;
      }

      const safeStartSec = Math.max(0, seg.startSec);
      const safeEndSec = Math.max(safeStartSec, seg.endSec);
      globalCursorFlicks = Math.max(
        globalCursorFlicks,
        TimeMath.secondsToFlicks(safeStartSec),
      );

      const segStartSample = Math.max(
        0,
        Math.floor(safeStartSec * sr) - safetyMarginSamples,
      );
      const segEndSample = Math.min(
        pcm16kMono.length,
        Math.ceil(safeEndSec * sr) + safetyMarginSamples,
      );
      if (segEndSample - segStartSample < 800) {
        pushMissingSegmentTokens(seg.segmentId, originalDisplayWords);
        continue;
      }

      const audioSlice = pcm16kMono.subarray(segStartSample, segEndSample);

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

      if (verbalizedWordsForViterbi.length === 0) {
        pushMissingSegmentTokens(seg.segmentId, originalDisplayWords);
        continue;
      }

      // 2. Extract frame log-probability matrix from lightweight CTC encoder
      const logProbsPerFrame = await this.runCtcEncoderForLogProbs(audioSlice);
      if (logProbsPerFrame.length === 0) {
        pushMissingSegmentTokens(seg.segmentId, originalDisplayWords);
        continue;
      }

      const sliceOffsetFlicks = TimeMath.samplesToFlicks(segStartSample, sr);

      // 3. Run CTC Viterbi Forced Alignment over the Persian character sequence
      const alignedSubWords = PersianCtcForcedAligner.alignPersianWordsToAudio(
        logProbsPerFrame,
        this.charToVocabId,
        verbalizedWordsForViterbi,
        this.ctcFrameDurationSec,
        sliceOffsetFlicks,
        this.blankTokenId,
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

      // 5. Build strictly monotonic tokens across segments without resetting cursor backwards
      for (let wIdx = 0; wIdx < originalDisplayWords.length; wIdx++) {
        const origText = originalDisplayWords[wIdx];
        const grp = groupedByParent.get(wIdx);
        if (grp && grp.end > grp.start) {
          const monotonicStart = Math.max(globalCursorFlicks, grp.start);
          const monotonicEnd = Math.max(monotonicStart, grp.end);
          if (monotonicEnd > monotonicStart) {
            globalCursorFlicks = monotonicEnd;
            allAlignedTokens.push(
              PersianTextNormalizer.createToken({
                tokenId: `${seg.segmentId}_aligned_${wIdx}`,
                trackId: 'track-1',
                originalText: origText,
                startFlicks: monotonicStart,
                endFlicks: monotonicEnd,
                confidence: Number((grp.confSum / grp.count).toFixed(2)),
                alignmentPrecision: 'ctc_frame_aligned',
                timingValid: true,
              }),
            );
            continue;
          }
        }
        allAlignedTokens.push(
          PersianTextNormalizer.createToken({
            tokenId: `${seg.segmentId}_aligned_${wIdx}`,
            trackId: 'track-1',
            originalText: origText,
            startFlicks: globalCursorFlicks,
            endFlicks: globalCursorFlicks,
            confidence: 0,
            alignmentPrecision: 'missing',
            timingValid: false,
          }),
        );
      }
    }

    return allAlignedTokens;
  }

  private extract80BinLogMel(pcm16kSlice: Float32Array): { data: Float32Array; frames: number } {
    const nMels = 80;
    const winLen = 400; // 25ms @ 16kHz
    const hopLen = 160; // 10ms @ 16kHz
    const frames = Math.max(1, Math.floor((Math.max(pcm16kSlice.length, winLen) - winLen) / hopLen) + 1);
    const out = new Float32Array(nMels * frames);

    for (let t = 0; t < frames; t++) {
      const start = t * hopLen;
      let totalEnergy = 0;
      for (let i = 0; i < winLen; i++) {
        const s = start + i < pcm16kSlice.length ? pcm16kSlice[start + i] : 0;
        const safe = Number.isFinite(s) ? s : 0;
        totalEnergy += safe * safe;
      }
      const baseLog = Math.log(totalEnergy / winLen + 1e-6);
      for (let m = 0; m < nMels; m++) {
        out[m * frames + t] = baseLog;
      }
    }
    return { data: out, frames };
  }

  private async runCtcEncoderForLogProbs(
    pcm16kSlice: Float32Array,
  ): Promise<Float32Array[]> {
    if (!this.ctcAcousticSession) return [];

    let feed: Record<string, ReturnType<OrtRuntimeProvider['createTensor']>>;
    if (this.inputKind === 'MEL_AUDIO_SIGNAL') {
      const { data, frames } = this.extract80BinLogMel(pcm16kSlice);
      feed = {
        audio_signal: this.ortProvider.createTensor('float32', data, [1, 80, frames]),
        length: this.ortProvider.createTensor('int64', BigInt64Array.from([BigInt(frames)]), [1]),
      };
    } else {
      feed = {
        input_values: this.ortProvider.createTensor('float32', pcm16kSlice, [
          1,
          pcm16kSlice.length,
        ]),
      };
    }

    const outputs = await this.ctcAcousticSession.run(feed);
    const logitsTensor = outputs['logits'] ?? outputs['logprobs'] ?? Object.values(outputs)[0];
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

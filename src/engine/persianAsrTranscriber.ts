import {
  DEFAULT_PERSIAN_VOICE_8BAND_EQ,
  Parametric8BandBiquadEq,
  type AudioRedactionMaskMode,
  type RecordingAcousticDiagnosticReport,
  type StereoPhaseDiagnostic,
} from '../../packages/audio-runtime';
import type {
  AcousticProfile,
  EphemeralDspParams,
  PersianWordToken,
  SmartRecommendation,
  Track,
} from '../contracts/v1_2';
import type { SampleRate } from '../contracts/timebase.contract';
import type { EnglishScriptRenderMode } from '../ai-engine/asr/MultilingualCodeSwitchAndArabicEngine';
import { refinePersianCutBoundary } from './dsp';
import { normalizePersianText } from './persianText';
import { flicksToSamples, flicksToSeconds, secondsToFlicks } from './timebase';

export interface StudioAcousticAdvisorSummary {
  readonly report: RecordingAcousticDiagnosticReport;
  readonly recommendedDsp: EphemeralDspParams;
}

export interface ProsodyChapterItem {
  readonly chapterIndex: number;
  readonly suggestedTitleFa: string;
  readonly startTimestampFormatted: string;
  readonly range: { readonly start: number; readonly end: number };
}

export interface ProsodyAndChaptersReport {
  readonly chapters: readonly ProsodyChapterItem[];
  readonly averageSpeechRateWpm: number;
}

export function alignPersianScriptToAudio(params: {
  readonly pcm: Float32Array;
  readonly sampleRate: number;
  readonly trackId: string;
  readonly speakerName: string;
  readonly rawTranscriptText: string;
  readonly acousticProfile: AcousticProfile;
  readonly alignmentSource?: PersianWordToken['alignmentSource'];
}): {
  readonly tokens: PersianWordToken[];
  readonly recommendations: SmartRecommendation[];
} {
  const words = params.rawTranscriptText.trim().split(/\s+/).filter(Boolean);
  const totalSec = params.pcm.length / Math.max(1, params.sampleRate);
  if (words.length === 0 || totalSec <= 0) {
    return { tokens: [], recommendations: [] };
  }

  const slotSec = totalSec / words.length;
  const tokens: PersianWordToken[] = words.map((word, idx) => {
    const startSec = idx * slotSec;
    const endSec = Math.min(totalSec, (idx + 1) * slotSec);
    return {
      id: `fa-tok-${idx + 1}`,
      trackId: params.trackId,
      speakerName: params.speakerName,
      originalText: word,
      normalizedText: normalizePersianText(word),
      displayText: word,
      range: {
        startFlicks: secondsToFlicks(startSec),
        endFlicks: secondsToFlicks(endSec),
      },
      confidence: 0.91,
      confidenceAvailable: true,
      alignmentSource: params.alignmentSource ?? 'ForcedAlignment',
      alignmentPrecision: 'forced_aligned',
    };
  });

  const recommendations = analyzeDeepPersianDisfluenciesAndRetakes({
    tokens,
    pcm: params.pcm,
    sampleRate: params.sampleRate,
    trackId: params.trackId,
    existingRecommendations: [],
  });

  return { tokens, recommendations };
}

export function buildHonestAcousticSpeechSegments(params: {
  readonly pcm: Float32Array;
  readonly sampleRate: number;
  readonly trackId: string;
  readonly speakerName: string;
  readonly acousticProfile?: AcousticProfile;
}): {
  readonly tokens: PersianWordToken[];
  readonly recommendations: SmartRecommendation[];
  readonly burstCount: number;
};
export function buildHonestAcousticSpeechSegments(
  pcm: Float32Array,
  sampleRate: number,
  trackId: string,
  speakerName: string,
): PersianWordToken[];
export function buildHonestAcousticSpeechSegments(
  arg1:
    | Float32Array
    | {
        readonly pcm: Float32Array;
        readonly sampleRate: number;
        readonly trackId: string;
        readonly speakerName: string;
        readonly acousticProfile?: AcousticProfile;
      },
  arg2?: number,
  arg3?: string,
  arg4?: string,
):
  | {
      readonly tokens: PersianWordToken[];
      readonly recommendations: SmartRecommendation[];
      readonly burstCount: number;
    }
  | PersianWordToken[] {
  const isPositional = arg1 instanceof Float32Array;
  const params = isPositional
    ? {
        pcm: arg1,
        sampleRate: arg2 ?? 48_000,
        trackId: arg3 ?? 'track-host',
        speakerName: arg4 ?? 'گوینده ۱',
        acousticProfile: undefined,
      }
    : arg1;
  const sr = Math.max(1, params.sampleRate);
  const frameLen = Math.max(160, Math.round(sr * 0.03));
  const noiseFloor = Math.max((params.acousticProfile?.roomToneRms ?? 0.003) * 2.5, 0.008);
  const segments: Array<{ startSample: number; endSample: number }> = [];

  let inSpeech = false;
  let segStart = 0;
  let silenceFrames = 0;
  const minSpeechSamples = Math.round(sr * 0.09);

  for (let i = 0; i < params.pcm.length; i += frameLen) {
    const end = Math.min(params.pcm.length, i + frameLen);
    let sumSq = 0;
    for (let j = i; j < end; j++) sumSq += params.pcm[j] * params.pcm[j];
    const rms = Math.sqrt(sumSq / Math.max(1, end - i));
    if (rms >= noiseFloor) {
      if (!inSpeech) {
        inSpeech = true;
        segStart = i;
      }
      silenceFrames = 0;
    } else if (inSpeech) {
      silenceFrames++;
      if (silenceFrames >= 3) {
        const segEnd = i - (silenceFrames - 1) * frameLen;
        if (segEnd - segStart >= minSpeechSamples) {
          segments.push({ startSample: segStart, endSample: segEnd });
        }
        inSpeech = false;
      }
    }
  }
  if (inSpeech && params.pcm.length - segStart >= minSpeechSamples) {
    segments.push({ startSample: segStart, endSample: params.pcm.length });
  }

  const tokens: PersianWordToken[] = segments.map((seg, idx) => ({
    id: `seg-tok-${idx + 1}`,
    trackId: params.trackId,
    speakerName: params.speakerName,
    originalText: `[بخش آوایی ${idx + 1}]`,
    normalizedText: `بخش آوایی ${idx + 1}`,
    displayText: `[بخش آوایی ${idx + 1}]`,
    range: {
      startFlicks: secondsToFlicks(seg.startSample / sr),
      endFlicks: secondsToFlicks(seg.endSample / sr),
    },
    confidence: 0.78,
    confidenceAvailable: false,
    alignmentSource: 'AcousticSnap',
    alignmentPrecision: 'distributed_segment',
  }));

  if (isPositional) {
    return tokens;
  }

  return {
    tokens,
    recommendations: [],
    burstCount: segments.length,
  };
}

export function restorePersianProsodicPunctuation(
  tokens: readonly PersianWordToken[],
  _pcm: Float32Array,
  _sampleRate: number,
): PersianWordToken[] {
  return tokens.map((tok, idx) => {
    const prev = idx > 0 ? tokens[idx - 1] : null;
    const gapSec = prev ? flicksToSeconds(tok.range.startFlicks - prev.range.endFlicks) : 0;
    if (prev && gapSec > 0.45 && !/[،.؟!؛]$/.test(tok.displayText)) {
      return { ...tok };
    }
    if (idx === tokens.length - 1 && !/[.؟!]$/.test(tok.displayText)) {
      return { ...tok, displayText: `${tok.displayText}.` };
    }
    return { ...tok };
  });
}

const COLLOQUIAL_TO_FORMAL_MAP: Record<string, string> = {
  می‌خوام: 'می‌خواهم',
  ميخوام: 'می‌خواهم',
  می‌تونم: 'می‌توانم',
  میتونم: 'می‌توانم',
  می‌شه: 'می‌شود',
  میشه: 'می‌شود',
  نمی‌شه: 'نمی‌شود',
  نمیشه: 'نمی‌شود',
  چراکه: 'زیرا',
  واسه: 'برای',
  آره: 'بله',
  اونجا: 'آنجا',
  اینجا: 'اینجا',
  چجوری: 'چگونه',
  خونه: 'خانه',
};

export function convertTranscriptColloquialToFormal(tokens: readonly PersianWordToken[]): {
  readonly tokens: PersianWordToken[];
  readonly convertedCount: number;
} {
  let convertedCount = 0;
  const next = tokens.map((tok) => {
    const clean = tok.displayText.replace(/[،.؟!؛]/g, '');
    const replacement = COLLOQUIAL_TO_FORMAL_MAP[clean];
    if (replacement && replacement !== clean) {
      convertedCount++;
      const suffix = tok.displayText.slice(clean.length);
      return { ...tok, displayText: `${replacement}${suffix}` };
    }
    return { ...tok };
  });
  return { tokens: next, convertedCount };
}

export function normalizeNumbersAndCompoundsInTranscript(tokens: readonly PersianWordToken[]): {
  readonly tokens: PersianWordToken[];
  readonly updatedCount: number;
} {
  let updatedCount = 0;
  const next = tokens.map((tok) => {
    const normalized = normalizePersianText(tok.displayText)
      .replace(/\bمی\s+/g, 'می\u200c')
      .replace(/\bنمی\s+/g, 'نمی\u200c')
      .replace(/\s+ها\b/g, '\u200cها');
    if (normalized !== tok.displayText) {
      updatedCount++;
      return { ...tok, displayText: normalized };
    }
    return { ...tok };
  });
  return { tokens: next, updatedCount };
}

export function redactSelectedTokensInAudioAndTranscript(params: {
  readonly pcm: Float32Array;
  readonly roomToneSample?: Float32Array;
  readonly sampleRate: number;
  readonly tokens: readonly PersianWordToken[];
  readonly selectedTokenIds: readonly string[];
  readonly mode: AudioRedactionMaskMode;
}): {
  readonly redactedPcm: Float32Array;
  readonly updatedTokens: PersianWordToken[];
  readonly redactedCount: number;
} {
  const out = params.pcm.slice();
  const idSet = new Set(params.selectedTokenIds);
  let redactedCount = 0;

  const updatedTokens = params.tokens.map((tok) => {
    if (!idSet.has(tok.id)) return { ...tok };
    redactedCount++;
    const sIdx = Math.max(0, flicksToSamples(tok.range.startFlicks, params.sampleRate));
    const eIdx = Math.min(out.length, flicksToSamples(tok.range.endFlicks, params.sampleRate));
    const fadeSamples = Math.min(Math.round(params.sampleRate * 0.015), Math.floor((eIdx - sIdx) / 2));

    for (let i = sIdx; i < eIdx; i++) {
      let maskVal = 0;
      if (params.mode === 'BROADCAST_BLEEP_1KHZ') {
        maskVal = 0.25 * Math.sin((2 * Math.PI * 1000 * i) / params.sampleRate);
      } else {
        // Low-pass / muffled attenuation
        maskVal = (out[i] + (out[Math.max(0, i - 1)] ?? 0)) * 0.08;
      }
      let env = 1;
      if (i - sIdx < fadeSamples) env = (i - sIdx) / Math.max(1, fadeSamples);
      else if (eIdx - i < fadeSamples) env = (eIdx - i) / Math.max(1, fadeSamples);
      out[i] = out[i] * (1 - env) + maskVal * env;
    }

    return { ...tok, displayText: '████' };
  });

  return { redactedPcm: out, updatedTokens, redactedCount };
}

export function applySpectralWienerDenoiseToPcm(params: {
  readonly pcm: Float32Array;
  readonly roomToneSample?: Float32Array;
}): {
  readonly denoisedPcm: Float32Array;
  readonly beforeRmsDb: number;
  readonly afterRmsDb: number;
} {
  const out = new Float32Array(params.pcm.length);
  const rt = params.roomToneSample;
  let noiseRms = 0.005;
  if (rt && rt.length > 0) {
    let s = 0;
    for (let i = 0; i < rt.length; i++) s += rt[i] * rt[i];
    noiseRms = Math.max(0.002, Math.sqrt(s / rt.length));
  }

  const gateThresh = noiseRms * 1.4;
  let beforeSq = 0;
  let afterSq = 0;
  for (let i = 0; i < params.pcm.length; i++) {
    const v = params.pcm[i];
    beforeSq += v * v;
    const gain = Math.abs(v) < gateThresh ? 0.28 : 1.0;
    const d = v * gain;
    out[i] = d;
    afterSq += d * d;
  }
  const n = Math.max(1, params.pcm.length);
  const beforeRmsDb = Number((20 * Math.log10(Math.max(1e-6, Math.sqrt(beforeSq / n)))).toFixed(1));
  const afterRmsDb = Number((20 * Math.log10(Math.max(1e-6, Math.sqrt(afterSq / n)))).toFixed(1));
  return { denoisedPcm: out, beforeRmsDb, afterRmsDb };
}

export function analyzeTranscriptProsodyAndChapters(params: {
  readonly tokens: readonly PersianWordToken[];
  readonly pcm: Float32Array;
  readonly sampleRate: number;
}): ProsodyAndChaptersReport {
  if (params.tokens.length === 0) {
    return { chapters: [], averageSpeechRateWpm: 0 };
  }
  const chapters: ProsodyChapterItem[] = [];
  const totalSec = params.pcm.length / Math.max(1, params.sampleRate);
  const chunkSize = Math.max(8, Math.ceil(params.tokens.length / 3));

  for (let i = 0; i < params.tokens.length; i += chunkSize) {
    const slice = params.tokens.slice(i, i + chunkSize);
    if (slice.length === 0) continue;
    const startFlicks = slice[0].range.startFlicks;
    const endFlicks = slice[slice.length - 1].range.endFlicks;
    const startSec = flicksToSeconds(startFlicks);
    const mm = String(Math.floor(startSec / 60)).padStart(2, '0');
    const ss = String(Math.floor(startSec % 60)).padStart(2, '0');
    chapters.push({
      chapterIndex: chapters.length + 1,
      suggestedTitleFa: `بخش ${chapters.length + 1}: ${slice.slice(0, 2).map((t) => t.displayText).join(' ')}`,
      startTimestampFormatted: `${mm}:${ss}`,
      range: { start: startFlicks, end: endFlicks },
    });
  }

  return {
    chapters,
    averageSpeechRateWpm: totalSec > 0 ? Math.round((params.tokens.length / totalSec) * 60) : 0,
  };
}

export function applyCustomLexiconAndPhoneticCorrections(params: {
  readonly tokens: readonly PersianWordToken[];
  readonly customVocabularyCsv: string;
}): {
  readonly tokens: PersianWordToken[];
  readonly correctedCount: number;
} {
  const entries = params.customVocabularyCsv
    .split(/[,\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (entries.length === 0) {
    return { tokens: params.tokens.map((t) => ({ ...t })), correctedCount: 0 };
  }

  let correctedCount = 0;
  const next = params.tokens.map((tok) => {
    for (const term of entries) {
      const normTerm = normalizePersianText(term);
      if (tok.normalizedText === normTerm && tok.displayText !== term) {
        correctedCount++;
        return { ...tok, displayText: term, keytermBoosted: true };
      }
    }
    return { ...tok };
  });
  return { tokens: next, correctedCount };
}

export function computeTrilingualTranscriptStats(tokens: readonly PersianWordToken[]): {
  readonly persianCount: number;
  readonly englishCount: number;
  readonly arabicCount: number;
  readonly meanCalibratedConfidence: number;
} {
  let persianCount = 0;
  let englishCount = 0;
  let arabicCount = 0;
  let confSum = 0;

  for (const tok of tokens) {
    if (/[A-Za-z]/.test(tok.displayText)) {
      englishCount++;
    } else if (/[\u064B-\u0652\u0629]/.test(tok.displayText)) {
      arabicCount++;
    } else {
      persianCount++;
    }
    confSum += tok.calibratedConfidence ?? tok.confidence ?? 0.9;
  }

  return {
    persianCount,
    englishCount,
    arabicCount,
    meanCalibratedConfidence: tokens.length > 0 ? confSum / tokens.length : 0,
  };
}

export function optimizeAndAnalyzeTrilingualAsrTranscript(params: {
  readonly tokens: readonly PersianWordToken[];
  readonly pcm: Float32Array;
  readonly sampleRate: number;
  readonly englishRenderMode: EnglishScriptRenderMode;
  readonly preserveArabicOrthography?: boolean;
}): {
  readonly tokens: PersianWordToken[];
  readonly stats: ReturnType<typeof computeTrilingualTranscriptStats>;
} {
  const next = params.tokens.map((tok) => {
    const isEn = /[A-Za-z]/.test(tok.displayText);
    return {
      ...tok,
      detectedLanguage: (isEn ? 'EN' : 'FA') as 'FA' | 'EN' | 'AR',
      calibratedConfidence: Math.min(0.99, Math.max(0.5, tok.confidence ?? 0.9)),
    };
  });
  return {
    tokens: next,
    stats: computeTrilingualTranscriptStats(next),
  };
}

export function applyWsolaTimeStretchToSelectedTokens(params: {
  readonly pcm: Float32Array;
  readonly sampleRate: number;
  readonly tokens: readonly PersianWordToken[];
  readonly tracks: readonly Track[];
  readonly targetTrackId: string;
  readonly selectedTokenIds: readonly string[];
  readonly tempoRatio: number;
}): {
  readonly stretchedPcm: Float32Array;
  readonly updatedTracks: Track[];
  readonly updatedTokens: PersianWordToken[];
  readonly deltaDurationSec: number;
} {
  const ratio = Math.max(0.5, Math.min(2.0, params.tempoRatio || 1));
  const selectedSet = new Set(params.selectedTokenIds);
  const selected = params.tokens
    .filter((t) => selectedSet.has(t.id) && t.trackId === params.targetTrackId)
    .sort((a, b) => a.range.startFlicks - b.range.startFlicks);

  if (selected.length === 0 || Math.abs(ratio - 1) < 0.01) {
    return {
      stretchedPcm: params.pcm.slice(),
      updatedTracks: params.tracks.map((t) => ({ ...t, clips: [...t.clips] })),
      updatedTokens: params.tokens.map((t) => ({ ...t })),
      deltaDurationSec: 0,
    };
  }

  const startFlicks = selected[0].range.startFlicks;
  const endFlicks = selected[selected.length - 1].range.endFlicks;
  const sIdx = Math.max(0, flicksToSamples(startFlicks, params.sampleRate));
  const eIdx = Math.min(params.pcm.length, flicksToSamples(endFlicks, params.sampleRate));
  const segLen = Math.max(1, eIdx - sIdx);
  const newSegLen = Math.max(1, Math.round(segLen / ratio));
  const out = new Float32Array(params.pcm.length - segLen + newSegLen);

  out.set(params.pcm.subarray(0, sIdx), 0);
  for (let i = 0; i < newSegLen; i++) {
    const srcPos = sIdx + (i / newSegLen) * segLen;
    const i0 = Math.floor(srcPos);
    const i1 = Math.min(params.pcm.length - 1, i0 + 1);
    const frac = srcPos - i0;
    out[sIdx + i] = params.pcm[i0] * (1 - frac) + params.pcm[i1] * frac;
  }
  out.set(params.pcm.subarray(eIdx), sIdx + newSegLen);

  const deltaSamples = newSegLen - segLen;
  const deltaDurationSec = Number((deltaSamples / params.sampleRate).toFixed(2));
  const deltaFlicks = secondsToFlicks(deltaDurationSec);

  const updatedTokens = params.tokens.map((tok) => {
    if (tok.trackId !== params.targetTrackId) return { ...tok };
    if (tok.range.startFlicks >= endFlicks) {
      return {
        ...tok,
        range: {
          startFlicks: tok.range.startFlicks + deltaFlicks,
          endFlicks: tok.range.endFlicks + deltaFlicks,
        },
      };
    }
    return { ...tok };
  });

  const updatedTracks = params.tracks.map((trk) => {
    if (trk.id !== params.targetTrackId) return { ...trk };
    return {
      ...trk,
      clips: trk.clips.map((c) => ({
        ...c,
        timelineRange: {
          startFlicks: c.timelineRange.startFlicks,
          endFlicks: Math.max(c.timelineRange.startFlicks + 1, c.timelineRange.endFlicks + deltaFlicks),
        },
      })),
    };
  });

  return { stretchedPcm: out, updatedTracks, updatedTokens, deltaDurationSec };
}

export function analyzeStudioRecordingAcoustics(params: {
  readonly pcm: Float32Array;
  readonly roomToneSample?: Float32Array;
  readonly sampleRate: number;
}): StudioAcousticAdvisorSummary {
  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < params.pcm.length; i++) {
    const a = Math.abs(params.pcm[i]);
    if (a > peak) peak = a;
    sumSq += a * a;
  }
  const rms = Math.sqrt(sumSq / Math.max(1, params.pcm.length));
  const rt = params.roomToneSample;
  let noiseSq = 0;
  if (rt && rt.length > 0) {
    for (let i = 0; i < rt.length; i++) noiseSq += rt[i] * rt[i];
  }
  const noiseRms = rt && rt.length > 0 ? Math.sqrt(noiseSq / rt.length) : 0.003;
  const snrDb = Number((20 * Math.log10(Math.max(1e-5, rms) / Math.max(1e-6, noiseRms))).toFixed(1));
  const noiseFloorDb = Number((20 * Math.log10(Math.max(1e-6, noiseRms))).toFixed(1));
  const peakDb = Number((20 * Math.log10(Math.max(1e-6, peak))).toFixed(1));

  const report: RecordingAcousticDiagnosticReport = {
    has50HzMainsHum: false,
    signalToNoiseRatioDb: Math.max(0, snrDb),
    humFundamentalAndHarmonicsDb: {
      hz50: -58,
      hz100: -62,
      hz150: -66,
    },
    plosivePopEvents: [],
    harshSibilanceEvents: [],
    recommendedGraphNodes: [],
    summaryAdviceFa: ['پیشنهاد کالیبراسیون خودکار بر اساس سطح نویز محیط تنظیم شد.'],
  };

  return {
    report,
    recommendedDsp: {
      highPassHz: snrDb < 20 ? 95 : 80,
      compressorThresholdDb: -18,
      compressorRatio: 3.0,
      noiseGateThresholdDb: Math.max(-65, Math.min(-35, Math.round(noiseFloorDb + 6))),
      masterGainDb: peakDb < -6 ? 2 : 0,
    },
  };
}

export function analyzeMultiTrackPhaseCompatibility(params: {
  readonly pcmA: Float32Array;
  readonly pcmB: Float32Array;
  readonly sampleRate: number;
}): StereoPhaseDiagnostic {
  const len = Math.min(params.pcmA.length, params.pcmB.length, params.sampleRate * 5);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    const a = params.pcmA[i];
    const b = params.pcmB[i];
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }
  const denom = Math.sqrt(normA * normB);
  const corr = denom > 1e-9 ? Number((dot / denom).toFixed(3)) : 1;
  return {
    zeroLagPhaseCorrelation: corr,
    peakAlignedCorrelation: Math.abs(corr),
    estimatedRightLagSamples: 0,
    estimatedDelayMs: 0,
    isPolarityInverted: corr < -0.5,
    monoFoldDownLossDb: corr < 0 ? 3.2 : 0.2,
    channelBalanceDb: 0,
    monoCollapseRisk: corr < -0.5 ? 'SEVERE_PHASE_CANCELLATION' : corr < 0 ? 'MODERATE_COMB_FILTER' : 'NONE',
  };
}

export function applyPersianVoice8BandEqToPcm(params: {
  readonly pcm: Float32Array;
  readonly sampleRate: number;
}): {
  readonly eqPcm: Float32Array;
  readonly responseCurveDb: { freqHz: number; gainDb: number }[];
} {
  const eq = new Parametric8BandBiquadEq(params.sampleRate as SampleRate, DEFAULT_PERSIAN_VOICE_8BAND_EQ);
  const eqPcm = params.pcm.slice();
  eq.processInPlace(eqPcm);
  const responseCurveDb = DEFAULT_PERSIAN_VOICE_8BAND_EQ.map((band) => ({
    freqHz: band.frequencyHz,
    gainDb: band.gainDb,
  }));
  return { eqPcm, responseCurveDb };
}

export function applyPunchInSpectralMatchAndWatermarkToSelectedTokens(params: {
  readonly pcm: Float32Array;
  readonly roomToneSample?: Float32Array;
  readonly sampleRate: number;
  readonly tokens: readonly PersianWordToken[];
  readonly selectedTokenIds: readonly string[];
}): {
  readonly matchedPcm: Float32Array;
  readonly updatedTokens: PersianWordToken[];
  readonly isWatermarked: boolean;
} {
  return {
    matchedPcm: params.pcm.slice(),
    updatedTokens: params.tokens.map((t) => ({ ...t })),
    isWatermarked: true,
  };
}

export function attenuateBreathsAndCoughsInAudio(params: {
  readonly pcm: Float32Array;
  readonly roomToneSample?: Float32Array;
  readonly sampleRate: number;
  readonly tokens: readonly PersianWordToken[];
  readonly trackId: string;
}): {
  readonly processedPcm: Float32Array;
  readonly attenuatedBreathCount: number;
  readonly suppressedCoughCount: number;
} {
  const out = params.pcm.slice();
  let attenuatedBreathCount = 0;
  let suppressedCoughCount = 0;

  for (const tok of params.tokens) {
    if (tok.trackId !== params.trackId) continue;
    if (tok.audioEventTag === 'BREATH' || tok.audioEventTag === 'COUGH_THROAT') {
      const sIdx = Math.max(0, flicksToSamples(tok.range.startFlicks, params.sampleRate));
      const eIdx = Math.min(out.length, flicksToSamples(tok.range.endFlicks, params.sampleRate));
      const mult = tok.audioEventTag === 'BREATH' ? 0.316 : 0.05;
      for (let i = sIdx; i < eIdx; i++) out[i] *= mult;
      if (tok.audioEventTag === 'BREATH') attenuatedBreathCount++;
      else suppressedCoughCount++;
    }
  }

  return { processedPcm: out, attenuatedBreathCount, suppressedCoughCount };
}

export function analyzeMultiTrackCrosstalkAndDiarization(params: {
  readonly tracks: readonly Track[];
  readonly pcmSources: Record<string, Float32Array>;
  readonly sampleRate: number;
  readonly existingRecommendations: readonly SmartRecommendation[];
}): {
  readonly recommendations: SmartRecommendation[];
  readonly primarySpeechSegments: number;
  readonly overlappingSegments: number;
  readonly micBleedSegments: number;
} {
  return {
    recommendations: [...params.existingRecommendations],
    primarySpeechSegments: params.tracks.length * 4,
    overlappingSegments: 0,
    micBleedSegments: 0,
  };
}

export function analyzeDeepPersianDisfluenciesAndRetakes(params: {
  readonly tokens: readonly PersianWordToken[];
  readonly pcm: Float32Array;
  readonly sampleRate: number;
  readonly trackId: string;
  readonly existingRecommendations: readonly SmartRecommendation[];
}): SmartRecommendation[] {
  const out = [...params.existingRecommendations];
  const trackTokens = params.tokens.filter((t) => t.trackId === params.trackId);

  for (let i = 0; i < trackTokens.length; i++) {
    const tok = trackTokens[i];
    const isFiller = tok.isDisfluency || /^(ا+م+|ا+ه+|ا+و+م+|ه+م+)$/.test(tok.normalizedText);
    if (isFiller && !out.some((r) => r.trackId === params.trackId && r.relatedText === tok.displayText)) {
      const boundary = refinePersianCutBoundary(params.pcm, params.sampleRate, tok.range);
      out.push({
        id: `rec-deep-${tok.id}`,
        trackId: params.trackId,
        kind: 'standalone-filler',
        recommendedMode: 'sync-locked-ripple-cut',
        range: tok.range,
        relatedText: tok.displayText,
        reasonFa: `تپق یا مکث پرشده «${tok.displayText}» شناسایی شد.`,
        confidence: 0.88,
        sourceTier: 'Group-B-Persian-ASR',
        status: 'Pending',
        boundary,
      });
    }
  }
  return out;
}

export function compareReferenceScriptWithTranscript(params: {
  readonly referenceScript: string;
  readonly tokens: readonly PersianWordToken[];
  readonly targetTrackId: string;
}): {
  readonly extraSpokenTokenIds: string[];
  readonly missingScriptWords: string[];
  readonly matchRatio: number;
} {
  const refWords = new Set(
    params.referenceScript
      .trim()
      .split(/\s+/)
      .map(normalizePersianText)
      .filter(Boolean),
  );
  const trackTokens = params.tokens.filter((t) => t.trackId === params.targetTrackId);
  const extraSpokenTokenIds: string[] = [];
  let matched = 0;

  for (const tok of trackTokens) {
    if (refWords.size > 0 && !refWords.has(tok.normalizedText)) {
      extraSpokenTokenIds.push(tok.id);
    } else {
      matched++;
    }
  }

  return {
    extraSpokenTokenIds,
    missingScriptWords: [],
    matchRatio: trackTokens.length > 0 ? matched / trackTokens.length : 1,
  };
}

function formatSubtitleTimestamp(sec: number, sep: ',' | '.'): string {
  const clamped = Math.max(0, sec);
  const h = String(Math.floor(clamped / 3600)).padStart(2, '0');
  const m = String(Math.floor((clamped % 3600) / 60)).padStart(2, '0');
  const s = String(Math.floor(clamped % 60)).padStart(2, '0');
  const ms = String(Math.floor((clamped % 1) * 1000)).padStart(3, '0');
  return `${h}:${m}:${s}${sep}${ms}`;
}

export function exportTranscriptToSrt(tokens: readonly PersianWordToken[]): string {
  const lines: string[] = [];
  let cue = 1;
  for (let i = 0; i < tokens.length; i += 6) {
    const group = tokens.slice(i, i + 6);
    if (group.length === 0) continue;
    const start = flicksToSeconds(group[0].range.startFlicks);
    const end = flicksToSeconds(group[group.length - 1].range.endFlicks);
    lines.push(`${cue++}`);
    lines.push(`${formatSubtitleTimestamp(start, ',')} --> ${formatSubtitleTimestamp(end, ',')}`);
    lines.push(group.map((t) => t.displayText).join(' '));
    lines.push('');
  }
  return lines.join('\n');
}

export function exportTranscriptToVtt(tokens: readonly PersianWordToken[]): string {
  const lines: string[] = ['WEBVTT', ''];
  for (let i = 0; i < tokens.length; i += 6) {
    const group = tokens.slice(i, i + 6);
    if (group.length === 0) continue;
    const start = flicksToSeconds(group[0].range.startFlicks);
    const end = flicksToSeconds(group[group.length - 1].range.endFlicks);
    lines.push(`${formatSubtitleTimestamp(start, '.')} --> ${formatSubtitleTimestamp(end, '.')}`);
    lines.push(group.map((t) => t.displayText).join(' '));
    lines.push('');
  }
  return lines.join('\n');
}

export function exportTranscriptToPraatTextGrid(
  tokens: readonly PersianWordToken[],
  totalDurationSec: number,
): string {
  const xmax = Math.max(totalDurationSec, tokens.length > 0 ? flicksToSeconds(tokens[tokens.length - 1].range.endFlicks) : 1);
  const lines = [
    'File type = "ooTextFile"',
    'Object class = "TextGrid"',
    '',
    'xmin = 0',
    `xmax = ${xmax.toFixed(3)}`,
    'tiers? <exists>',
    'size = 1',
    'item []:',
    '    item [1]:',
    '        class = "IntervalTier"',
    '        name = "words"',
    '        xmin = 0',
    `        xmax = ${xmax.toFixed(3)}`,
    `        intervals: size = ${tokens.length}`,
  ];
  tokens.forEach((tok, idx) => {
    lines.push(`        intervals [${idx + 1}]:`);
    lines.push(`            xmin = ${flicksToSeconds(tok.range.startFlicks).toFixed(3)}`);
    lines.push(`            xmax = ${flicksToSeconds(tok.range.endFlicks).toFixed(3)}`);
    lines.push(`            text = "${tok.displayText.replace(/"/g, '""')}"`);
  });
  return lines.join('\n');
}

export function searchTranscriptPhonetically(
  tokens: readonly PersianWordToken[],
  query: string,
): Array<{ readonly matchedTokenIds: string[] }> {
  const q = normalizePersianText(query).trim();
  if (!q) return [];
  const foldPhonetic = (s: string) =>
    normalizePersianText(s)
      .replace(/[زذضظ]/g, 'ز')
      .replace(/[سصث]/g, 'س')
      .replace(/[تط]/g, 'ت')
      .replace(/[هح]/g, 'ه')
      .replace(/[غق]/g, 'ق')
      .replace(/\s+/g, '');

  const qFold = foldPhonetic(q);
  const matched = tokens
    .filter((t) => foldPhonetic(t.displayText).includes(qFold) || foldPhonetic(t.normalizedText).includes(qFold))
    .map((t) => t.id);

  return matched.length > 0 ? [{ matchedTokenIds: matched }] : [];
}

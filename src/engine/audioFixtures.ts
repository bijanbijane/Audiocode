import type {
  AudioAsset,
  PersianWordToken,
  SmartRecommendation,
  Track,
} from '../contracts/v1_2';
import { buildPeakPyramid } from './peakPyramid';
import { secondsToFlicks } from './timebase';

export interface LoadedStudioProject {
  projectName: string;
  sampleRate: number;
  assets: Record<string, AudioAsset>;
  pcmSources: Record<string, Float32Array>;
  tracks: Track[];
  tokens: PersianWordToken[];
  recommendations: SmartRecommendation[];
  resamplerStats: {
    inputSampleRate: number;
    outputSampleRate: number;
    cutoffHz: number;
    filterTaps: number;
    aliasingAttenuationDb: number;
    downsampledLength: number;
  };
  runtimeResourceLease?: { dispose: () => void };
}

export class ProjectResourceLeaseSlot {
  private activeLease: { dispose: () => void } | null = null;

  public replaceWith(nextLease: { dispose: () => void } | null): void {
    if (this.activeLease && this.activeLease !== nextLease) {
      try {
        this.activeLease.dispose();
      } catch {
        // ignore
      }
    }
    this.activeLease = nextLease;
  }

  public clear(): void {
    this.replaceWith(null);
  }
}

function synthesizePersianVoiceCadencePcm(
  durationSec: number,
  sampleRate: number,
  wordSpans: ReadonlyArray<{ startSec: number; endSec: number; pitchHz?: number }>,
): Float32Array {
  const totalSamples = Math.max(1, Math.round(durationSec * sampleRate));
  const pcm = new Float32Array(totalSamples);

  // Subtle ambient room tone
  let seed = 1337;
  for (let i = 0; i < totalSamples; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const white = (seed / 0xffffffff) * 2 - 1;
    pcm[i] = white * 0.0025;
  }

  for (const span of wordSpans) {
    const startIdx = Math.max(0, Math.floor(span.startSec * sampleRate));
    const endIdx = Math.min(totalSamples, Math.ceil(span.endSec * sampleRate));
    const spanLen = endIdx - startIdx;
    if (spanLen <= 4) continue;

    const f0 = span.pitchHz ?? 145;
    for (let i = startIdx; i < endIdx; i++) {
      const localT = (i - startIdx) / sampleRate;
      const norm = (i - startIdx) / spanLen;
      const env = Math.sin(Math.PI * Math.min(1, norm * 4)) * Math.sin(Math.PI * Math.min(1, (1 - norm) * 4));
      const formant =
        0.55 * Math.sin(2 * Math.PI * f0 * localT) +
        0.28 * Math.sin(2 * Math.PI * f0 * 2.1 * localT) +
        0.12 * Math.sin(2 * Math.PI * 520 * localT);
      pcm[i] += formant * env * 0.32;
    }
  }
  return pcm;
}

export function buildDefaultPersianPodcastProject(): LoadedStudioProject {
  const sampleRate = 48_000;
  const durationSec = 10.5;
  const assetId = 'asset-host-ep42';
  const trackId = 'track-host';

  const demoWords: Array<{
    id: string;
    text: string;
    startSec: number;
    endSec: number;
    isFiller?: boolean;
  }> = [
    { id: 'tok-1', text: 'سلام', startSec: 0.35, endSec: 0.85 },
    { id: 'tok-2', text: 'به', startSec: 0.92, endSec: 1.15 },
    { id: 'tok-3', text: 'قسمت', startSec: 1.22, endSec: 1.75 },
    { id: 'tok-4', text: 'چهل‌ودوم', startSec: 1.82, endSec: 2.55 },
    { id: 'tok-5', text: 'پادکست', startSec: 2.62, endSec: 3.25 },
    { id: 'tok-6', text: 'آواپرداز', startSec: 3.32, endSec: 4.10 },
    { id: 'tok-7', text: 'اممم', startSec: 4.35, endSec: 4.95, isFiller: true },
    { id: 'tok-8', text: 'خوش', startSec: 5.85, endSec: 6.30 },
    { id: 'tok-9', text: 'آمدید؛', startSec: 6.36, endSec: 7.05 },
    { id: 'tok-10', text: 'امروز', startSec: 7.20, endSec: 7.78 },
    { id: 'tok-11', text: 'درباره', startSec: 7.85, endSec: 8.42 },
    { id: 'tok-12', text: 'پردازش', startSec: 8.50, endSec: 9.18 },
    { id: 'tok-13', text: 'گفتار', startSec: 9.25, endSec: 9.95 },
  ];

  const pcm = synthesizePersianVoiceCadencePcm(
    durationSec,
    sampleRate,
    demoWords.map((w, idx) => ({
      startSec: w.startSec,
      endSec: w.endSec,
      pitchHz: 138 + (idx % 4) * 11,
    })),
  );

  const asset: AudioAsset = {
    id: assetId,
    name: 'Episode_42_Host_Clean_48k.wav',
    contentHash: 'demo-ep42-sha256-fixture',
    partialFingerprint: 'demo-ep42-fp',
    contentVersion: 1,
    fileSizeBytes: pcm.byteLength,
    container: 'synthetic-pcm',
    codec: 'float32-pcm',
    nativeSampleRate: sampleRate,
    sourceChannelCount: 1,
    channelLayout: 'mono',
    exactSampleCount: pcm.length,
    durationFlicks: secondsToFlicks(durationSec),
    importTimestamp: Date.now(),
    validationStatus: 'verified',
    seekTable: [],
    peakPyramid: buildPeakPyramid(assetId, [pcm], sampleRate),
    acousticProfile: {
      assetId,
      noiseFloorDbfs: -52,
      roomToneRms: 0.0025,
      roomToneSample: pcm.slice(0, sampleRate),
      sampleRate,
    },
    storageLifecycle: 'ready',
    storageBackend: 'Synthetic-Fixture',
    blockSizeSamples: sampleRate * 4,
  };

  const tracks: Track[] = [
    {
      id: trackId,
      name: 'میزبان (Host)',
      speakerLabel: 'گوینده اصلی',
      syncGroupId: 'podcast-sync-1',
      muted: false,
      solo: false,
      gainDb: 0,
      pan: 0,
      clips: [
        {
          id: 'clip-host-1',
          assetId,
          trackId,
          kind: 'speech',
          timelineRange: { startFlicks: 0, endFlicks: secondsToFlicks(durationSec) },
          sourceStartFlicks: 0,
          fadeInMs: 5,
          fadeOutMs: 5,
          gainDb: 0,
          muted: false,
        },
      ],
    },
  ];

  const tokens: PersianWordToken[] = demoWords.map((w) => ({
    id: w.id,
    trackId,
    speakerName: 'گوینده اصلی',
    originalText: w.text,
    normalizedText: w.text.replace(/؛/g, ''),
    displayText: w.text,
    range: {
      startFlicks: secondsToFlicks(w.startSec),
      endFlicks: secondsToFlicks(w.endSec),
    },
    confidence: 0.94,
    confidenceAvailable: true,
    alignmentSource: 'ForcedAlignment',
    isDisfluency: Boolean(w.isFiller),
  }));

  const fillerRange = {
    startFlicks: secondsToFlicks(4.3),
    endFlicks: secondsToFlicks(5.0),
  };
  const pauseRange = {
    startFlicks: secondsToFlicks(5.05),
    endFlicks: secondsToFlicks(5.8),
  };

  const recommendations: SmartRecommendation[] = [
    {
      id: 'rec-demo-filler-1',
      trackId,
      kind: 'standalone-filler',
      recommendedMode: 'sync-locked-ripple-cut',
      range: fillerRange,
      relatedText: 'اممم',
      reasonFa: 'تپق آوایی مستقل «اممم» پیش از ادامه جمله شناسایی شد.',
      confidence: 0.92,
      sourceTier: 'Group-B-Persian-ASR',
      status: 'Pending',
      boundary: {
        rawRange: fillerRange,
        snappedRange: fillerRange,
        rmsValleyShiftMs: -4,
        zeroCrossingAdjusted: true,
        microCrossfadeMs: 10,
        pitchPlateauDetected: true,
        trailingEzafeRisk: false,
        reasonFa: 'اسنپ خودکار به دره انرژی پیش و پس از تپق',
      },
    },
    {
      id: 'rec-demo-pause-1',
      trackId,
      kind: 'long-pause',
      recommendedMode: 'sync-locked-ripple-cut',
      range: pauseRange,
      relatedText: 'مکث طولانی (0.75s)',
      reasonFa: 'مکث طولانی‌تر از آستانه طبیعی بین دو بخش جمله',
      confidence: 0.89,
      sourceTier: 'Group-A-DSP',
      status: 'Pending',
      boundary: {
        rawRange: pauseRange,
        snappedRange: pauseRange,
        rmsValleyShiftMs: 0,
        zeroCrossingAdjusted: true,
        microCrossfadeMs: 10,
        pitchPlateauDetected: false,
        trailingEzafeRisk: false,
        reasonFa: 'مرز سکوت با Micro-Crossfade ۱۰ms تنظیم شد',
      },
    },
  ];

  return {
    projectName: 'قسمت ۴۲ پادکست فارسی (نمونه آماده)',
    sampleRate,
    assets: { [assetId]: asset },
    pcmSources: { [assetId]: pcm },
    tracks,
    tokens,
    recommendations,
    resamplerStats: {
      inputSampleRate: sampleRate,
      outputSampleRate: 16_000,
      cutoffHz: 7200,
      filterTaps: 63,
      aliasingAttenuationDb: 74,
      downsampledLength: Math.round(durationSec * 16_000),
    },
  };
}

export function buildSyntheticMicRecordingPcm(sampleRate = 48_000): {
  readonly pcm: Float32Array;
  readonly defaultScript: string;
} {
  const defaultScript = 'این یک برداشت آزمایشی استودیو برای هم‌ترازی گفتار فارسی است';
  const words = defaultScript.split(/\s+/);
  const durationSec = Math.max(4, words.length * 0.55 + 0.6);
  const spans = words.map((_, i) => ({
    startSec: 0.3 + i * 0.55,
    endSec: 0.3 + i * 0.55 + 0.42,
    pitchHz: 150 + (i % 3) * 14,
  }));
  return {
    pcm: synthesizePersianVoiceCadencePcm(durationSec, sampleRate, spans),
    defaultScript,
  };
}

export function ingestRecordedPcmTake(params: {
  readonly pcm: Float32Array;
  readonly sampleRate: number;
  readonly takeName: string;
  readonly transcriptHint?: string;
}): LoadedStudioProject {
  const assetId = `asset-mic-${Date.now().toString(36)}`;
  const trackId = 'track-host';
  const durationSec = params.pcm.length / Math.max(1, params.sampleRate);
  const words = (params.transcriptHint || 'برداشت صدای استودیو').trim().split(/\s+/).filter(Boolean);
  const step = durationSec / Math.max(1, words.length);

  const tokens: PersianWordToken[] = words.map((w, idx) => ({
    id: `mic-tok-${idx + 1}`,
    trackId,
    speakerName: 'میکروفون استودیو',
    originalText: w,
    normalizedText: w,
    displayText: w,
    range: {
      startFlicks: secondsToFlicks(idx * step + 0.05),
      endFlicks: secondsToFlicks((idx + 1) * step - 0.04),
    },
    confidence: 0.9,
    confidenceAvailable: true,
    alignmentSource: 'ForcedAlignment',
  }));

  const asset: AudioAsset = {
    id: assetId,
    name: params.takeName,
    contentHash: `mic_${assetId}`,
    partialFingerprint: `mic_fp_${assetId}`,
    contentVersion: 1,
    fileSizeBytes: params.pcm.byteLength,
    container: 'wav',
    codec: 'float32-pcm',
    nativeSampleRate: params.sampleRate,
    sourceChannelCount: 1,
    channelLayout: 'mono',
    exactSampleCount: params.pcm.length,
    durationFlicks: secondsToFlicks(durationSec),
    importTimestamp: Date.now(),
    validationStatus: 'verified',
    seekTable: [],
    peakPyramid: buildPeakPyramid(assetId, [params.pcm], params.sampleRate),
    acousticProfile: {
      assetId,
      noiseFloorDbfs: -50,
      roomToneRms: 0.003,
      roomToneSample: params.pcm.slice(0, Math.min(params.pcm.length, params.sampleRate)),
      sampleRate: params.sampleRate,
    },
    storageLifecycle: 'ready',
    storageBackend: 'InMemory-Mic',
    blockSizeSamples: params.sampleRate * 4,
  };

  return {
    projectName: params.takeName.replace(/\.wav$/i, ''),
    sampleRate: params.sampleRate,
    assets: { [assetId]: asset },
    pcmSources: { [assetId]: params.pcm },
    tracks: [
      {
        id: trackId,
        name: 'ضبط استودیو',
        speakerLabel: 'گوینده',
        syncGroupId: null,
        muted: false,
        solo: false,
        gainDb: 0,
        pan: 0,
        clips: [
          {
            id: `clip-${assetId}`,
            assetId,
            trackId,
            kind: 'speech',
            timelineRange: { startFlicks: 0, endFlicks: secondsToFlicks(durationSec) },
            sourceStartFlicks: 0,
            fadeInMs: 5,
            fadeOutMs: 5,
            gainDb: 0,
            muted: false,
          },
        ],
      },
    ],
    tokens,
    recommendations: [],
    resamplerStats: {
      inputSampleRate: params.sampleRate,
      outputSampleRate: 16_000,
      cutoffHz: 7200,
      filterTaps: 63,
      aliasingAttenuationDb: 74,
      downsampledLength: Math.round(durationSec * 16_000),
    },
  };
}

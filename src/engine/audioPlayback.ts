import type {
  AudioAsset,
  EphemeralDspParams,
  FlickRange,
  Track,
} from '../contracts/v1_2';
import type { DspBypassFlags } from './processingGraph';
import { flicksToSamples, flicksToSeconds } from './timebase';

function applySimpleDspChain(
  samples: Float32Array,
  sampleRate: number,
  dspParams?: EphemeralDspParams,
  bypass?: DspBypassFlags,
): Float32Array {
  if (!dspParams || samples.length === 0) return samples;
  const out = new Float32Array(samples.length);
  const gainLinear = Math.pow(10, (dspParams.masterGainDb ?? 0) / 20);
  const dt = 1 / Math.max(1, sampleRate);
  const rc = 1 / (2 * Math.PI * Math.max(20, dspParams.highPassHz || 80));
  const alpha = rc / (rc + dt);
  const applyHpf = !bypass?.highPassBypassed && dspParams.highPassHz > 20;

  let prevX = 0;
  let prevY = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    let y = x;
    if (applyHpf) {
      y = alpha * (prevY + x - prevX);
      prevX = x;
      prevY = y;
    }
    y *= gainLinear;
    if (!bypass?.limiterBypassed) {
      if (y > 0.98) y = 0.98;
      else if (y < -0.98) y = -0.98;
    }
    out[i] = y;
  }
  return out;
}

function renderTracksWindowPcm(params: {
  readonly tracks: readonly Track[];
  readonly pcmSources: Record<string, Float32Array>;
  readonly sampleRate: number;
  readonly startSec: number;
  readonly endSec: number;
  readonly dspParams?: EphemeralDspParams;
  readonly dspBypassFlags?: DspBypassFlags;
}): Float32Array {
  const startSample = Math.max(0, Math.floor(params.startSec * params.sampleRate));
  const endSample = Math.max(startSample, Math.ceil(params.endSec * params.sampleRate));
  const len = endSample - startSample;
  if (len <= 0) return new Float32Array(0);

  const mix = new Float32Array(len);
  const anySolo = params.tracks.some((t) => t.solo);

  for (const track of params.tracks) {
    if (track.muted) continue;
    if (anySolo && !track.solo) continue;
    const trackGain = Math.pow(10, (track.gainDb ?? 0) / 20);

    for (const clip of track.clips) {
      if (clip.muted) continue;
      const clipStartSample = flicksToSamples(clip.timelineRange.startFlicks, params.sampleRate);
      const clipEndSample = flicksToSamples(clip.timelineRange.endFlicks, params.sampleRate);
      const overlapStart = Math.max(startSample, clipStartSample);
      const overlapEnd = Math.min(endSample, clipEndSample);
      if (overlapEnd <= overlapStart) continue;

      const pcm = params.pcmSources[clip.assetId];
      if (!pcm) continue;

      const clipGain = trackGain * Math.pow(10, (clip.gainDb ?? 0) / 20);
      const srcBase = flicksToSamples(clip.sourceStartFlicks, params.sampleRate);
      const fadeSamples = Math.max(1, Math.round((Math.max(clip.fadeInMs, clip.fadeOutMs, 5) / 1000) * params.sampleRate));

      for (let s = overlapStart; s < overlapEnd; s++) {
        const srcIdx = srcBase + (s - clipStartSample);
        if (srcIdx < 0 || srcIdx >= pcm.length) continue;
        let sample = pcm[srcIdx] * clipGain;
        if (clip.kind === 'room-tone-fill') {
          sample *= 0.04;
        }
        const distFromStart = s - clipStartSample;
        const distFromEnd = clipEndSample - s;
        if (distFromStart < fadeSamples) {
          sample *= distFromStart / fadeSamples;
        } else if (distFromEnd < fadeSamples) {
          sample *= distFromEnd / fadeSamples;
        }
        mix[s - startSample] += sample;
      }
    }
  }

  return applySimpleDspChain(mix, params.sampleRate, params.dspParams, params.dspBypassFlags);
}

export function buildSplicePreviewBuffer(params: {
  readonly tracksBeforeEdit: readonly Track[];
  readonly tracksAfterEdit: readonly Track[];
  readonly assets: Record<string, AudioAsset>;
  readonly pcmSources: Record<string, Float32Array>;
  readonly sampleRate: number;
  readonly cutRange: FlickRange;
  readonly dspParams?: EphemeralDspParams;
  readonly dspBypassFlags?: DspBypassFlags;
  readonly mode: 'before' | 'after';
}): Float32Array {
  const cutStartSec = flicksToSeconds(params.cutRange.startFlicks);
  const cutEndSec = flicksToSeconds(params.cutRange.endFlicks);
  const startSec = Math.max(0, cutStartSec - 1.1);
  const endSec =
    params.mode === 'before'
      ? cutEndSec + 1.1
      : cutStartSec + 1.1;

  return renderTracksWindowPcm({
    tracks: params.mode === 'before' ? params.tracksBeforeEdit : params.tracksAfterEdit,
    pcmSources: params.pcmSources,
    sampleRate: params.sampleRate,
    startSec,
    endSec,
    dspParams: params.dspParams,
    dspBypassFlags: params.dspBypassFlags,
  });
}

export class StudioAudioTransport {
  private audioCtx: AudioContext | null = null;
  private sourceNode: AudioBufferSourceNode | null = null;
  private rafId: number | null = null;
  private timerId: ReturnType<typeof setInterval> | null = null;
  private playing = false;
  private playSeq = 0;

  public getIsPlaying(): boolean {
    return this.playing;
  }

  private ensureAudioContext(sampleRate: number): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!this.audioCtx || this.audioCtx.state === 'closed') {
      try {
        this.audioCtx = new Ctor({ sampleRate });
      } catch {
        this.audioCtx = new Ctor();
      }
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  public stop(): void {
    this.playSeq++;
    this.playing = false;
    if (this.sourceNode) {
      try {
        this.sourceNode.onended = null;
        this.sourceNode.stop();
        this.sourceNode.disconnect();
      } catch {
        // ignore already stopped
      }
      this.sourceNode = null;
    }
    if (this.rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  public dispose(): void {
    this.stop();
    if (this.audioCtx && this.audioCtx.state !== 'closed') {
      void this.audioCtx.close().catch(() => {});
    }
    this.audioCtx = null;
  }

  public playBuffer(
    samples: Float32Array,
    sampleRate: number,
    startOffsetSec: number,
    onTick: (timelineSec: number) => void,
    onEnded: () => void,
  ): void {
    this.stop();
    const seq = this.playSeq;
    const durationSec = samples.length / Math.max(1, sampleRate);
    if (durationSec <= 0) {
      onEnded();
      return;
    }

    this.playing = true;
    const ctx = this.ensureAudioContext(sampleRate);
    const startWallMs = performance.now();

    if (ctx && samples.length > 0) {
      const audioBuf = ctx.createBuffer(1, samples.length, sampleRate);
      audioBuf.getChannelData(0).set(samples);
      const src = ctx.createBufferSource();
      src.buffer = audioBuf;
      src.connect(ctx.destination);
      src.onended = () => {
        if (this.playSeq !== seq) return;
        this.stop();
        onEnded();
      };
      this.sourceNode = src;
      src.start(0);
    }

    this.timerId = setInterval(() => {
      if (this.playSeq !== seq) return;
      const elapsedSec = (performance.now() - startWallMs) / 1000;
      if (elapsedSec >= durationSec) {
        this.stop();
        onEnded();
        return;
      }
      onTick(startOffsetSec + elapsedSec);
    }, 33);
  }

  public playTimelineWindowed(params: {
    readonly tracks: readonly Track[];
    readonly assets: Record<string, AudioAsset>;
    readonly pcmSources: Record<string, Float32Array>;
    readonly readAssetRange?: (assetId: string, startSample: number, length: number) => Promise<Float32Array>;
    readonly sampleRate: number;
    readonly startTimelineSec: number;
    readonly totalDurationSec: number;
    readonly endTimelineSec: number;
    readonly loop: boolean;
    readonly playbackRate: number;
    readonly dspParams?: EphemeralDspParams;
    readonly dspBypassFlags?: DspBypassFlags;
    readonly onTick: (timelineSec: number) => void;
    readonly onMeter?: (peakDb: number, rmsDb: number) => void;
    readonly onEnded: () => void;
  }): void {
    this.stop();
    const seq = this.playSeq;
    const startSec = Math.max(0, Math.min(params.totalDurationSec, params.startTimelineSec));
    const endSec = Math.max(startSec, Math.min(params.totalDurationSec, params.endTimelineSec));
    const windowDuration = endSec - startSec;
    if (windowDuration <= 0.01) {
      params.onEnded();
      return;
    }

    const pcmWindow = renderTracksWindowPcm({
      tracks: params.tracks,
      pcmSources: params.pcmSources,
      sampleRate: params.sampleRate,
      startSec,
      endSec,
      dspParams: params.dspParams,
      dspBypassFlags: params.dspBypassFlags,
    });

    this.playing = true;
    const rate = Math.max(0.5, Math.min(3, params.playbackRate || 1));
    const ctx = this.ensureAudioContext(params.sampleRate);

    if (ctx && pcmWindow.length > 0) {
      const audioBuf = ctx.createBuffer(1, pcmWindow.length, params.sampleRate);
      audioBuf.getChannelData(0).set(pcmWindow);
      const src = ctx.createBufferSource();
      src.buffer = audioBuf;
      src.playbackRate.value = rate;
      src.loop = params.loop;
      src.connect(ctx.destination);
      src.onended = () => {
        if (this.playSeq !== seq || params.loop) return;
        this.stop();
        params.onEnded();
      };
      this.sourceNode = src;
      src.start(0);
    }

    const startWallMs = performance.now();
    this.timerId = setInterval(() => {
      if (this.playSeq !== seq) return;
      const elapsedTimelineSec = ((performance.now() - startWallMs) / 1000) * rate;
      let curSec = startSec + elapsedTimelineSec;
      if (curSec >= endSec) {
        if (params.loop) {
          curSec = startSec + ((elapsedTimelineSec) % windowDuration);
        } else {
          this.stop();
          params.onTick(endSec);
          params.onEnded();
          return;
        }
      }
      params.onTick(curSec);
      if (params.onMeter && pcmWindow.length > 0) {
        const samplePos = Math.min(
          pcmWindow.length - 1,
          Math.max(0, Math.floor((curSec - startSec) * params.sampleRate)),
        );
        const endPos = Math.min(pcmWindow.length, samplePos + 1024);
        let peak = 0;
        let sumSq = 0;
        for (let i = samplePos; i < endPos; i++) {
          const a = Math.abs(pcmWindow[i]);
          if (a > peak) peak = a;
          sumSq += a * a;
        }
        const rms = endPos > samplePos ? Math.sqrt(sumSq / (endPos - samplePos)) : 0;
        const peakDb = peak > 1e-6 ? 20 * Math.log10(peak) : -60;
        const rmsDb = rms > 1e-6 ? 20 * Math.log10(rms) : -60;
        params.onMeter(Number(peakDb.toFixed(1)), Number(rmsDb.toFixed(1)));
      }
    }, 33);
  }
}

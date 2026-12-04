import { resampleTo16kMono } from '../../engine/resampler';

export interface DownmixPhaseDiagnostics {
  readonly phaseInversionDetected: boolean;
  readonly deadChannelFallbackUsed: boolean;
  readonly activeChannelCount: number;
}

export interface DownmixStreamResult {
  readonly mono: Float32Array;
  readonly diagnostics: DownmixPhaseDiagnostics;
}

export function downmixStreamToMonoPhaseSafe(params: {
  readonly totalFrames: number;
  readonly channels: number;
  readonly readSample: (frame: number, channel: number) => number;
}): DownmixStreamResult {
  const { totalFrames, channels, readSample } = params;
  const chCount = Math.max(1, Math.floor(channels));
  const frames = Math.max(0, Math.floor(totalFrames));

  if (frames === 0) {
    return {
      mono: new Float32Array(0),
      diagnostics: {
        phaseInversionDetected: false,
        deadChannelFallbackUsed: false,
        activeChannelCount: 0,
      },
    };
  }

  if (chCount === 1) {
    const mono = new Float32Array(frames);
    for (let f = 0; f < frames; f++) {
      const s = readSample(f, 0);
      if (!Number.isFinite(s)) {
        throw new Error('PCM buffer contains non-finite (NaN/Infinity) sample values.');
      }
      mono[f] = s;
    }
    return {
      mono,
      diagnostics: {
        phaseInversionDetected: false,
        deadChannelFallbackUsed: false,
        activeChannelCount: 1,
      },
    };
  }

  // First pass: validate finite samples + compute RMS and correlation with candidate channels
  const sumSq = new Float64Array(chCount);
  const sampleStride = Math.max(1, Math.floor(frames / 8192));
  for (let f = 0; f < frames; f++) {
    for (let c = 0; c < chCount; c++) {
      const s = readSample(f, c);
      if (!Number.isFinite(s)) {
        throw new Error('PCM buffer contains non-finite (NaN/Infinity) sample values.');
      }
      sumSq[c] += s * s;
    }
  }

  const rms = new Float64Array(chCount);
  let maxRms = 0;
  let refChannel = 0;
  for (let c = 0; c < chCount; c++) {
    rms[c] = Math.sqrt(sumSq[c] / frames);
    if (rms[c] > maxRms) {
      maxRms = rms[c];
      refChannel = c;
    }
  }

  const deadThreshold = maxRms > 0 ? Math.max(1e-6, maxRms * 1e-3) : 1e-6;
  const active: boolean[] = new Array(chCount).fill(false);
  let deadChannelFallbackUsed = false;
  let activeChannelCount = 0;
  for (let c = 0; c < chCount; c++) {
    if (rms[c] > deadThreshold) {
      active[c] = true;
      activeChannelCount += 1;
    } else {
      deadChannelFallbackUsed = true;
    }
  }

  if (activeChannelCount === 0) {
    return {
      mono: new Float32Array(frames),
      diagnostics: {
        phaseInversionDetected: false,
        deadChannelFallbackUsed: true,
        activeChannelCount: 0,
      },
    };
  }

  const signs = new Float64Array(chCount);
  signs.fill(1);
  let phaseInversionDetected = false;

  const refDot = new Float64Array(chCount);
  let refEnergy = 0;
  for (let f = 0; f < frames; f += sampleStride) {
    const r = readSample(f, refChannel);
    refEnergy += r * r;
    for (let c = 0; c < chCount; c++) {
      if (!active[c] || c === refChannel) continue;
      refDot[c] += r * readSample(f, c);
    }
  }

  for (let c = 0; c < chCount; c++) {
    if (!active[c] || c === refChannel) continue;
    let chEnergy = 0;
    for (let f = 0; f < frames; f += sampleStride) {
      const s = readSample(f, c);
      chEnergy += s * s;
    }
    const denom = Math.sqrt(refEnergy * chEnergy);
    if (denom > 1e-12) {
      const corr = refDot[c] / denom;
      if (corr < -0.35) {
        signs[c] = -1;
        phaseInversionDetected = true;
      }
    }
  }

  const mono = new Float32Array(frames);
  const inv = 1 / activeChannelCount;
  for (let f = 0; f < frames; f++) {
    let acc = 0;
    for (let c = 0; c < chCount; c++) {
      if (!active[c]) continue;
      acc += readSample(f, c) * signs[c];
    }
    mono[f] = acc * inv;
  }

  return {
    mono,
    diagnostics: {
      phaseInversionDetected,
      deadChannelFallbackUsed,
      activeChannelCount,
    },
  };
}

export interface ConditionPcmResult {
  readonly pcm16k: Float32Array;
  readonly sampleRateHz: 16000;
  readonly channels: 1;
  readonly diagnostics: DownmixPhaseDiagnostics;
}

export function conditionPcmTo16kMono(params: {
  readonly pcm: Float32Array;
  readonly sampleRateHz: number;
  readonly channels?: number;
  readonly layout?: 'interleaved' | 'planar';
}): ConditionPcmResult {
  const { pcm, sampleRateHz, channels = 1, layout = 'interleaved' } = params;
  if (!Number.isFinite(sampleRateHz) || sampleRateHz <= 0) {
    throw new Error(`Invalid sampleRateHz (${sampleRateHz}) for PCM conditioning.`);
  }
  const chCount = Math.max(1, Math.floor(channels));
  if (pcm.length === 0) {
    return {
      pcm16k: new Float32Array(0),
      sampleRateHz: 16000,
      channels: 1,
      diagnostics: {
        phaseInversionDetected: false,
        deadChannelFallbackUsed: false,
        activeChannelCount: 0,
      },
    };
  }

  // Scan EVERY sample for non-finite values
  for (let i = 0; i < pcm.length; i++) {
    if (!Number.isFinite(pcm[i])) {
      throw new Error('PCM buffer contains non-finite (NaN/Infinity) sample values.');
    }
  }

  const totalFrames = Math.floor(pcm.length / chCount);
  let mono: Float32Array;
  let diagnostics: DownmixPhaseDiagnostics;

  if (chCount === 1) {
    mono = pcm;
    diagnostics = {
      phaseInversionDetected: false,
      deadChannelFallbackUsed: false,
      activeChannelCount: 1,
    };
  } else {
    const downmixed = downmixStreamToMonoPhaseSafe({
      totalFrames,
      channels: chCount,
      readSample:
        layout === 'planar'
          ? (frame, ch) => pcm[ch * totalFrames + frame]
          : (frame, ch) => pcm[frame * chCount + ch],
    });
    mono = downmixed.mono;
    diagnostics = downmixed.diagnostics;
  }

  if (Math.round(sampleRateHz) === 16000) {
    const copy = new Float32Array(mono.length);
    copy.set(mono);
    return {
      pcm16k: copy,
      sampleRateHz: 16000,
      channels: 1,
      diagnostics,
    };
  }

  const resampled = resampleTo16kMono([mono], sampleRateHz, 16000).samples;
  return {
    pcm16k: resampled,
    sampleRateHz: 16000,
    channels: 1,
    diagnostics,
  };
}

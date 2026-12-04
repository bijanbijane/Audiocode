export const SHAHAB_FEATURE_CONFIG_VERSION = 'KALDI_FBANK80_SR16K_V1' as const;

export interface ShahabKaldiFbankConfig {
  readonly sampleRateHz: number;
  readonly numMelBins: number;
  readonly frameLengthMs: number;
  readonly frameShiftMs: number;
  readonly preemphasisCoeff: number;
  readonly lowFreqHz: number;
  readonly highFreqHz: number;
  readonly removeDcOffset: boolean;
  readonly windowType: 'povey' | 'hann';
}

export const DEFAULT_SHAHAB_FBANK_CONFIG: ShahabKaldiFbankConfig = Object.freeze({
  sampleRateHz: 16000,
  numMelBins: 80,
  frameLengthMs: 25,
  frameShiftMs: 10,
  preemphasisCoeff: 0.97,
  lowFreqHz: 20,
  highFreqHz: 7600,
  removeDcOffset: true,
  windowType: 'povey',
});

export interface ShahabExtractedFeatures {
  readonly data: Float32Array;
  readonly numFrames: number;
  readonly numBins: number;
}

function hzToMel(hz: number): number {
  return 1127 * Math.log(1 + hz / 700);
}

function nextPowerOf2(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

function fftInPlace(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = (-2 * Math.PI) / len;
    const wStepRe = Math.cos(angle);
    const wStepIm = Math.sin(angle);
    for (let start = 0; start < n; start += len) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < half; k++) {
        const idx1 = start + k;
        const idx2 = idx1 + half;
        const tRe = wRe * re[idx2] - wIm * im[idx2];
        const tIm = wRe * im[idx2] + wIm * re[idx2];
        re[idx2] = re[idx1] - tRe;
        im[idx2] = im[idx1] - tIm;
        re[idx1] += tRe;
        im[idx1] += tIm;
        const nextWRe = wRe * wStepRe - wIm * wStepIm;
        wIm = wRe * wStepIm + wIm * wStepRe;
        wRe = nextWRe;
      }
    }
  }
}

interface MelFilterBank {
  readonly fftSize: number;
  readonly halfBins: number;
  readonly numMelBins: number;
  readonly binStart: Int32Array;
  readonly binEnd: Int32Array;
  readonly weights: Float32Array[];
}

const melBankCache = new Map<string, MelFilterBank>();

function getMelFilterBank(config: ShahabKaldiFbankConfig, fftSize: number): MelFilterBank {
  const key = `${config.sampleRateHz}:${fftSize}:${config.numMelBins}:${config.lowFreqHz}:${config.highFreqHz}`;
  const cached = melBankCache.get(key);
  if (cached) return cached;

  const numMelBins = config.numMelBins;
  const halfBins = (fftSize >> 1) + 1;
  const fftBinWidth = config.sampleRateHz / fftSize;
  const melLow = hzToMel(config.lowFreqHz);
  const nyquist = config.sampleRateHz / 2;
  const highFreq = config.highFreqHz > 0 ? Math.min(config.highFreqHz, nyquist) : nyquist;
  const melHigh = hzToMel(highFreq);
  const melDelta = (melHigh - melLow) / (numMelBins + 1);

  const binStart = new Int32Array(numMelBins);
  const binEnd = new Int32Array(numMelBins);
  const weights: Float32Array[] = new Array(numMelBins);

  for (let m = 0; m < numMelBins; m++) {
    const leftMel = melLow + m * melDelta;
    const centerMel = melLow + (m + 1) * melDelta;
    const rightMel = melLow + (m + 2) * melDelta;

    let first = halfBins;
    let last = -1;
    const w = new Float32Array(halfBins);
    for (let k = 0; k < halfBins; k++) {
      const freq = k * fftBinWidth;
      const mel = hzToMel(freq);
      let weight = 0;
      if (mel > leftMel && mel < rightMel) {
        if (mel <= centerMel) {
          weight = (mel - leftMel) / Math.max(1e-12, centerMel - leftMel);
        } else {
          weight = (rightMel - mel) / Math.max(1e-12, rightMel - centerMel);
        }
      }
      if (weight > 0) {
        w[k] = weight;
        if (k < first) first = k;
        if (k > last) last = k;
      }
    }
    if (last < first) {
      binStart[m] = 0;
      binEnd[m] = 0;
      weights[m] = new Float32Array(0);
    } else {
      binStart[m] = first;
      binEnd[m] = last + 1;
      weights[m] = w.subarray(first, last + 1);
    }
  }

  const bank: MelFilterBank = { fftSize, halfBins, numMelBins, binStart, binEnd, weights };
  melBankCache.set(key, bank);
  return bank;
}

export function extractKaldiFbank80(
  pcm16k: Float32Array,
  config: ShahabKaldiFbankConfig = DEFAULT_SHAHAB_FBANK_CONFIG,
  _mode: 'BASELINE' | 'OPTIMIZED' = 'OPTIMIZED',
): ShahabExtractedFeatures {
  const numBins = config.numMelBins;
  const frameLen = Math.max(1, Math.round((config.sampleRateHz * config.frameLengthMs) / 1000));
  const frameShift = Math.max(1, Math.round((config.sampleRateHz * config.frameShiftMs) / 1000));
  const numFrames =
    pcm16k.length >= frameLen ? 1 + Math.floor((pcm16k.length - frameLen) / frameShift) : 0;

  if (numFrames === 0) {
    return { data: new Float32Array(0), numFrames: 0, numBins };
  }

  const fftSize = nextPowerOf2(frameLen);
  const bank = getMelFilterBank(config, fftSize);
  const window = new Float32Array(frameLen);
  const denom = Math.max(1, frameLen - 1);
  for (let i = 0; i < frameLen; i++) {
    const hann = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / denom);
    window[i] = config.windowType === 'povey' ? Math.pow(hann, 0.85) : hann;
  }

  const out = new Float32Array(numFrames * numBins);
  const frameBuf = new Float32Array(frameLen);
  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);
  const power = new Float32Array(bank.halfBins);
  const eps = 1.1920929e-7;

  for (let f = 0; f < numFrames; f++) {
    const offset = f * frameShift;
    let sum = 0;
    for (let i = 0; i < frameLen; i++) {
      const s = pcm16k[offset + i];
      frameBuf[i] = s;
      sum += s;
    }
    const mean = config.removeDcOffset ? sum / frameLen : 0;

    re.fill(0);
    im.fill(0);
    for (let i = 0; i < frameLen; i++) {
      const cur = frameBuf[i] - mean;
      const prev = i === 0 ? cur : frameBuf[i - 1] - mean;
      re[i] = (cur - config.preemphasisCoeff * prev) * window[i];
    }

    fftInPlace(re, im);

    for (let k = 0; k < bank.halfBins; k++) {
      power[k] = re[k] * re[k] + im[k] * im[k];
    }

    const rowOffset = f * numBins;
    for (let m = 0; m < numBins; m++) {
      const sBin = bank.binStart[m];
      const eBin = bank.binEnd[m];
      const w = bank.weights[m];
      let melEnergy = 0;
      for (let k = sBin, wi = 0; k < eBin; k++, wi++) {
        melEnergy += power[k] * w[wi];
      }
      out[rowOffset + m] = Math.log(Math.max(melEnergy, eps));
    }
  }

  return { data: out, numFrames, numBins };
}

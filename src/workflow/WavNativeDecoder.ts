/**
 * AVAPARDAZ — NATIVE MULTI-CHANNEL WAV DECODER & WAVEFORM PEAK EXTRACTOR
 *
 * Decodes PCM16, PCM24, and IEEE Float32 RIFF/WAVE files directly into planar Float32Array[]
 * preserving exact original sample rate and channel count (mono, stereo, multi-channel)
 * for sample-exact Engine 03 rendering without unnecessary resampling or FFmpeg round-trips.
 */

import type { SampleRate } from '../contracts/timebase.contract';
import { AVAPARDAZ_MEMORY_POLICY } from '../runtime/memory/MemoryPolicy';
import type { MemoryBudgetManager, MemoryReservation } from '../runtime/memory/MemoryBudgetManager';

export interface DecodedNativeWav {
  readonly sampleRate: SampleRate;
  readonly rawSampleRateHz: number;
  readonly channelCount: number;
  readonly bitsPerSample: 16 | 24 | 32;
  readonly audioFormat: 1 | 3; // 1 = PCM, 3 = IEEE Float
  readonly totalSamples: number;
  readonly durationSec: number;
  readonly channels: readonly Float32Array[];
  readonly monoDownmix: Float32Array;
  readonly memoryReservation?: MemoryReservation;
}

const SUPPORTED_SAMPLE_RATES: readonly SampleRate[] = [16000, 22050, 24000, 32000, 44100, 48000, 96000];

export function snapToSupportedSampleRate(hz: number): SampleRate {
  if ((SUPPORTED_SAMPLE_RATES as readonly number[]).includes(hz)) {
    return hz as SampleRate;
  }
  let best: SampleRate = 16000;
  let minDiff = Infinity;
  for (const sr of SUPPORTED_SAMPLE_RATES) {
    const diff = Math.abs(sr - hz);
    if (diff < minDiff) {
      minDiff = diff;
      best = sr;
    }
  }
  return best;
}

export function isSupportedExactSampleRate(hz: number): hz is SampleRate {
  return (SUPPORTED_SAMPLE_RATES as readonly number[]).includes(hz);
}

function readUint64Le(view: DataView, offset: number): number {
  const lo = BigInt(view.getUint32(offset, true));
  const hi = BigInt(view.getUint32(offset + 4, true));
  return Number((hi << 32n) | lo);
}

/**
 * Decodes RIFF/WAVE and RF64/WAVE PCM16 / PCM24 / Float32 directly into planar Float32Array channels.
 * Strictly validates complete chunk bounds, container length, fmt consistency, and payload sizes.
 * Returns null if the buffer is not a valid PCM/Float32 RIFF or RF64 WAV.
 */
export function decodeNativeWavToPlanar(
  bytes: Buffer | Uint8Array,
  memoryBudgetManager?: MemoryBudgetManager,
): DecodedNativeWav | null {
  if (bytes.byteLength < 44) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  const wave = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  if ((magic !== 'RIFF' && magic !== 'RF64') || wave !== 'WAVE') return null;
  const declaredRiffSize32 = view.getUint32(4, true);
  if (
    (magic === 'RIFF' && declaredRiffSize32 + 8 !== bytes.byteLength) ||
    (magic === 'RF64' && declaredRiffSize32 !== 0xffffffff)
  ) {
    return null;
  }

  let offset = 12;
  let audioFormat = 0;
  let channelCount = 0;
  let rawSampleRateHz = 0;
  let byteRate = 0;
  let blockAlign = 0;
  let bitsPerSample = 0;
  let foundFmt = false;
  let foundData = false;
  let ds64RiffSize: number | null = null;
  let ds64DataSize: number | null = null;
  let ds64SampleCount: number | null = null;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset < bytes.byteLength) {
    if (offset + 8 > bytes.byteLength) return null;
    const chunkId = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3],
    );
    const rawChunkSize = view.getUint32(offset + 4, true);
    const payloadStart = offset + 8;
    let chunkSize = rawChunkSize;

    if (chunkId === 'data' && magic === 'RF64' && rawChunkSize === 0xffffffff) {
      if (ds64DataSize === null || !Number.isSafeInteger(ds64DataSize)) return null;
      chunkSize = ds64DataSize;
    }

    const chunkEnd = payloadStart + chunkSize;
    const paddedEnd = chunkEnd + (chunkSize % 2);
    if (
      !Number.isSafeInteger(chunkEnd) ||
      !Number.isSafeInteger(paddedEnd) ||
      paddedEnd > bytes.byteLength
    ) {
      return null;
    }

    if (chunkId === 'ds64') {
      if (
        magic !== 'RF64' ||
        ds64RiffSize !== null ||
        chunkSize < 28
      ) {
        return null;
      }
      ds64RiffSize = readUint64Le(view, payloadStart);
      ds64DataSize = readUint64Le(view, payloadStart + 8);
      ds64SampleCount = readUint64Le(view, payloadStart + 16);
      const tableLength = view.getUint32(payloadStart + 24, true);
      if (
        !Number.isSafeInteger(ds64RiffSize) ||
        !Number.isSafeInteger(ds64DataSize) ||
        !Number.isSafeInteger(ds64SampleCount) ||
        chunkSize < 28 + tableLength * 12
      ) {
        return null;
      }
    } else if (chunkId === 'fmt ') {
      if (foundFmt || chunkSize < 16) return null;
      audioFormat = view.getUint16(payloadStart, true);
      channelCount = view.getUint16(payloadStart + 2, true);
      rawSampleRateHz = view.getUint32(payloadStart + 4, true);
      byteRate = view.getUint32(payloadStart + 8, true);
      blockAlign = view.getUint16(payloadStart + 12, true);
      bitsPerSample = view.getUint16(payloadStart + 14, true);
      if (audioFormat === 0xfffe) {
        if (chunkSize < 40 || view.getUint16(payloadStart + 16, true) < 22) return null;
        const validBitsPerSample = view.getUint16(payloadStart + 18, true);
        const subFormatTag = view.getUint16(payloadStart + 24, true);
        // Standard Microsoft KSDATAFORMAT_SUBTYPE tail: 0000-0010-8000-00aa00389b71
        const validExtGuidTail =
          view.getUint16(payloadStart + 26, true) === 0x0000 &&
          view.getUint16(payloadStart + 28, true) === 0x0000 &&
          view.getUint16(payloadStart + 30, true) === 0x0010 &&
          bytes[payloadStart + 32] === 0x80 &&
          bytes[payloadStart + 33] === 0x00 &&
          bytes[payloadStart + 34] === 0x00 &&
          bytes[payloadStart + 35] === 0xaa &&
          bytes[payloadStart + 36] === 0x00 &&
          bytes[payloadStart + 37] === 0x38 &&
          bytes[payloadStart + 38] === 0x9b &&
          bytes[payloadStart + 39] === 0x71;
        if (
          validExtGuidTail &&
          (subFormatTag === 1 || subFormatTag === 3) &&
          (validBitsPerSample === 0 || validBitsPerSample === bitsPerSample)
        ) {
          audioFormat = subFormatTag;
        } else {
          return null;
        }
      }
      foundFmt = true;
    } else if (chunkId === 'data') {
      if (foundData || !foundFmt || chunkSize <= 0) return null;
      foundData = true;
      dataOffset = payloadStart;
      dataSize = chunkSize;
    }

    offset = paddedEnd;
  }

  if (
    magic === 'RF64' &&
    (ds64RiffSize !== bytes.byteLength - 8 ||
      ds64DataSize !== dataSize ||
      ds64SampleCount === null)
  ) {
    return null;
  }

  if (
    !foundFmt ||
    !foundData ||
    dataOffset < 0 ||
    dataSize <= 0 ||
    channelCount < 1 ||
    channelCount > 8 ||
    rawSampleRateHz <= 0
  ) {
    return null;
  }

  const isPcm16 = audioFormat === 1 && bitsPerSample === 16;
  const isPcm24 = audioFormat === 1 && bitsPerSample === 24;
  const isFloat32 = audioFormat === 3 && bitsPerSample === 32;
  if (!isPcm16 && !isPcm24 && !isFloat32) {
    return null;
  }

  const bytesPerSample = bitsPerSample / 8;
  const frameBytes = bytesPerSample * channelCount;
  if (blockAlign !== frameBytes || byteRate !== rawSampleRateHz * frameBytes) {
    return null;
  }
  if (dataSize % frameBytes !== 0) {
    return null;
  }
  const totalSamples = Math.floor(dataSize / frameBytes);
  if (totalSamples <= 0) return null;
  if (ds64SampleCount !== null && ds64SampleCount !== 0 && ds64SampleCount !== totalSamples) {
    return null;
  }
  const decodedByteLength = totalSamples * (channelCount + 1) * Float32Array.BYTES_PER_ELEMENT;
  if (
    !Number.isSafeInteger(decodedByteLength) ||
    decodedByteLength <= 0 ||
    decodedByteLength > AVAPARDAZ_MEMORY_POLICY.hardLimitBytes
  ) {
    return null;
  }

  const reservation = memoryBudgetManager?.reserve({
    owner: 'wav-native-decoder:planar-output',
    category: 'decoded-audio',
    bytes: decodedByteLength,
    priority: 'protected',
    protectedUserData: true,
  });

  try {
    const channels: Float32Array[] = Array.from(
      { length: channelCount },
      () => new Float32Array(totalSamples),
    );
    const monoDownmix = new Float32Array(totalSamples);

    for (let i = 0; i < totalSamples; i++) {
      let monoSum = 0;
      const frameStart = dataOffset + i * frameBytes;
      for (let c = 0; c < channelCount; c++) {
        const samplePos = frameStart + c * bytesPerSample;
        let val = 0;
        if (isPcm16) {
          val = view.getInt16(samplePos, true) / 32768;
        } else if (isPcm24) {
          const b0 = bytes[samplePos];
          const b1 = bytes[samplePos + 1];
          const b2 = bytes[samplePos + 2];
          let int24 = b0 | (b1 << 8) | (b2 << 16);
          if (int24 & 0x800000) int24 |= ~0xffffff;
          val = int24 / 8388608;
        } else {
          const raw = view.getFloat32(samplePos, true);
          val = Number.isFinite(raw) ? Math.max(-1, Math.min(1, raw)) : 0;
        }
        channels[c][i] = val;
        monoSum += val;
      }
      monoDownmix[i] = monoSum / channelCount;
    }

    return {
      sampleRate: snapToSupportedSampleRate(rawSampleRateHz),
      rawSampleRateHz,
      channelCount,
      bitsPerSample: bitsPerSample as 16 | 24 | 32,
      audioFormat: audioFormat as 1 | 3,
      totalSamples,
      durationSec: Number((totalSamples / rawSampleRateHz).toFixed(4)),
      channels,
      monoDownmix,
      memoryReservation: reservation,
    };
  } catch (error) {
    if (reservation) memoryBudgetManager?.release(reservation);
    throw error;
  }
}

/**
 * Downsamples real decoded mono PCM into N normalized peak buckets [0..1] for honest
 * waveform visualization in the Web App (never synthetic/random bars).
 */
export function computeRealWaveformPeaks(
  monoSamples: Float32Array,
  bucketCount = 240,
): number[] {
  const safeBuckets = Math.max(16, Math.min(1000, Math.trunc(bucketCount)));
  if (monoSamples.length === 0) return Array(safeBuckets).fill(0);
  const peaks: number[] = new Array(safeBuckets);
  const samplesPerBucket = monoSamples.length / safeBuckets;

  for (let b = 0; b < safeBuckets; b++) {
    const start = Math.floor(b * samplesPerBucket);
    const end = Math.min(monoSamples.length, Math.max(start + 1, Math.floor((b + 1) * samplesPerBucket)));
    let maxAbs = 0;
    for (let i = start; i < end; i++) {
      const a = Math.abs(monoSamples[i]);
      if (Number.isFinite(a) && a > maxAbs) maxAbs = a;
    }
    peaks[b] = Number(Math.min(1, maxAbs).toFixed(4));
  }
  return peaks;
}

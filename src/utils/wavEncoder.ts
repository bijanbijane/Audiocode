/**
 * Pure PCM Float32 -> 16-bit signed linear PCM RIFF/WAVE encoder for browser/Node useboard.
 * Used to persist the built-in sample podcast into IndexedDB without network fetches.
 */
export function encodePcm16MonoWavBytes(samples: Float32Array, sampleRate: number): Uint8Array {
  const safeRate = Math.max(8000, Math.round(sampleRate || 48000));
  const numFrames = samples.length;
  const dataBytes = numFrames * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // Subchunk1Size (16 for PCM)
  view.setUint16(20, 1, true); // AudioFormat (1 = PCM)
  view.setUint16(22, 1, true); // NumChannels (mono)
  view.setUint32(24, safeRate, true); // SampleRate
  view.setUint32(28, safeRate * 2, true); // ByteRate
  view.setUint16(32, 2, true); // BlockAlign
  view.setUint16(34, 16, true); // BitsPerSample
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);

  let byteOffset = 44;
  for (let i = 0; i < numFrames; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0));
    const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    view.setInt16(byteOffset, int16, true);
    byteOffset += 2;
  }

  return new Uint8Array(buffer);
}

export function mixTracksToMonoPcm(sources: readonly Float32Array[]): Float32Array {
  if (sources.length === 0) return new Float32Array(0);
  const maxLength = sources.reduce((max, s) => Math.max(max, s.length), 0);
  const mixed = new Float32Array(maxLength);
  const scale = sources.length > 1 ? 1 / Math.sqrt(sources.length) : 1;
  for (let i = 0; i < maxLength; i += 1) {
    let sum = 0;
    for (let s = 0; s < sources.length; s += 1) {
      sum += sources[s][i] ?? 0;
    }
    mixed[i] = Math.max(-1, Math.min(1, sum * scale));
  }
  return mixed;
}

export function encodePcm16MonoWavFile(
  sources: readonly Float32Array[],
  sampleRate: number,
  fileName: string,
): File {
  const mono = mixTracksToMonoPcm(sources);
  const wavBytes = encodePcm16MonoWavBytes(mono, sampleRate);
  const copy = new Uint8Array(wavBytes.byteLength);
  copy.set(wavBytes);
  return new File([copy], fileName, { type: 'audio/wav' });
}

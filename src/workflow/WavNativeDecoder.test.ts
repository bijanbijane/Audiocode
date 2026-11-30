import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeNativeWavToPlanar } from './WavNativeDecoder';
import { parseWavHeaderStreaming } from '../engine/streamingIngest';
import { MemoryBudgetManager } from '../runtime/memory/MemoryBudgetManager';

function makePcm16Wav(channelCount: 1 | 2, frames: number): Uint8Array {
  const dataBytes = frames * channelCount * 2;
  const bytes = new Uint8Array(44 + dataBytes);
  const view = new DataView(bytes.buffer);
  const writeText = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index++) {
      view.setUint8(offset + index, value.charCodeAt(index));
    }
  };
  writeText(0, 'RIFF');
  view.setUint32(4, bytes.byteLength - 8, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channelCount, true);
  view.setUint32(24, 16_000, true);
  view.setUint32(28, 16_000 * channelCount * 2, true);
  view.setUint16(32, channelCount * 2, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < channelCount; channel++) {
      view.setInt16(44 + (frame * channelCount + channel) * 2, channel ? -16_384 : 16_384, true);
    }
  }
  return bytes;
}

function makeExtensiblePcm16Wav(
  channelCount: 1 | 2,
  frames: number,
  validBitsPerSample = 16,
): Uint8Array {
  const dataBytes = frames * channelCount * 2;
  const bytes = new Uint8Array(68 + dataBytes);
  const view = new DataView(bytes.buffer);
  const writeText = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index++) {
      view.setUint8(offset + index, value.charCodeAt(index));
    }
  };
  writeText(0, 'RIFF');
  view.setUint32(4, bytes.byteLength - 8, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 40, true);
  view.setUint16(20, 0xfffe, true);
  view.setUint16(22, channelCount, true);
  view.setUint32(24, 16_000, true);
  view.setUint32(28, 16_000 * channelCount * 2, true);
  view.setUint16(32, channelCount * 2, true);
  view.setUint16(34, 16, true);
  view.setUint16(36, 22, true);
  view.setUint16(38, validBitsPerSample, true);
  view.setUint32(40, channelCount === 1 ? 4 : 3, true);
  view.setUint16(44, 1, true);
  view.setUint16(46, 0, true);
  view.setUint16(48, 0, true);
  view.setUint16(50, 0x0010, true);
  bytes.set([0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71], 52);
  writeText(60, 'data');
  view.setUint32(64, dataBytes, true);
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < channelCount; channel++) {
      view.setInt16(68 + (frame * channelCount + channel) * 2, channel ? -16_384 : 16_384, true);
    }
  }
  return bytes;
}

function makeRf64Wav(): Uint8Array {
  const riff = makePcm16Wav(1, 16);
  const bytes = new Uint8Array(riff.byteLength + 36);
  bytes.set(riff.subarray(0, 12));
  const view = new DataView(bytes.buffer);
  const writeText = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index++) {
      view.setUint8(offset + index, value.charCodeAt(index));
    }
  };
  writeText(0, 'RF64');
  view.setUint32(4, 0xffffffff, true);
  writeText(12, 'ds64');
  view.setUint32(16, 28, true);
  view.setBigUint64(20, BigInt(bytes.byteLength - 8), true);
  view.setBigUint64(28, BigInt(riff.byteLength - 44), true);
  view.setBigUint64(36, 16n, true);
  view.setUint32(44, 0, true);
  bytes.set(riff.subarray(12), 48);
  view.setUint32(76, 0xffffffff, true);
  return bytes;
}

function appendWavChunk(bytes: Uint8Array, id: string, payload: Uint8Array): Uint8Array {
  const paddedLength = payload.length + (payload.length % 2);
  const appended = new Uint8Array(bytes.length + 8 + paddedLength);
  appended.set(bytes);
  const view = new DataView(appended.buffer);
  for (let index = 0; index < 4; index++) {
    view.setUint8(bytes.length + index, id.charCodeAt(index));
  }
  view.setUint32(bytes.length + 4, payload.length, true);
  appended.set(payload, bytes.length + 8);
  view.setUint32(4, appended.length - 8, true);
  return appended;
}

test('WAV decoders preserve mono/stereo source channel count and mono-fold semantics', async () => {
  for (const channelCount of [1, 2] as const) {
    const bytes = makePcm16Wav(channelCount, 16);
    const decoded = decodeNativeWavToPlanar(bytes);
    assert.ok(decoded);
    assert.equal(decoded.channelCount, channelCount);
    assert.equal(decoded.totalSamples, 16);
    assert.equal(decoded.channels.length, channelCount);
    assert.equal(decoded.monoDownmix[0], channelCount === 1 ? 0.5 : 0);

    const layout = await parseWavHeaderStreaming(new Blob([bytes.buffer as ArrayBuffer]));
    assert.equal(layout?.numChannels, channelCount);
    assert.equal(layout?.totalSamples, 16);
  }
});

test('WAV_FORMAT_EXTENSIBLE PCM is accepted only when valid-bit metadata matches decoded samples', async () => {
  const bytes = makeExtensiblePcm16Wav(2, 16);
  const decoded = decodeNativeWavToPlanar(bytes);
  const layout = await parseWavHeaderStreaming(new Blob([bytes.buffer as ArrayBuffer]));
  assert.equal(decoded?.audioFormat, 1);
  assert.equal(decoded?.channelCount, 2);
  assert.equal(layout?.audioFormat, 1);
  assert.equal(layout?.numChannels, 2);

  const unsupportedValidBits = makeExtensiblePcm16Wav(2, 16, 12);
  assert.equal(decodeNativeWavToPlanar(unsupportedValidBits), null);
  assert.equal(
    await parseWavHeaderStreaming(new Blob([unsupportedValidBits.buffer as ArrayBuffer])),
    null,
  );
});

test('native WAV decoder accepts complete RF64 and rejects mismatched ds64 lengths', () => {
  const bytes = makeRf64Wav();
  assert.equal(decodeNativeWavToPlanar(bytes)?.totalSamples, 16);

  const invalidDs64 = bytes.slice();
  new DataView(invalidDs64.buffer).setBigUint64(20, BigInt(invalidDs64.byteLength), true);
  assert.equal(decodeNativeWavToPlanar(invalidDs64), null);
});

test('WAV decoders reject inconsistent RIFF lengths and truncated data chunks', async () => {
  const valid = makePcm16Wav(2, 16);
  const truncated = valid.slice(0, valid.byteLength - 2);
  assert.equal(decodeNativeWavToPlanar(truncated), null);
  assert.equal(
    await parseWavHeaderStreaming(new Blob([truncated.buffer as ArrayBuffer])),
    null,
  );

  const invalidChunkSize = makePcm16Wav(1, 16);
  new DataView(invalidChunkSize.buffer).setUint32(40, 4_096, true);
  assert.equal(decodeNativeWavToPlanar(invalidChunkSize), null);
  assert.equal(
    await parseWavHeaderStreaming(new Blob([invalidChunkSize.buffer as ArrayBuffer])),
    null,
  );
});

test('streaming WAV parser validates all RIFF chunks after data and rejects duplicate data chunks', async () => {
  const wav = makePcm16Wav(1, 16);
  const trailingMetadata = appendWavChunk(wav, 'JUNK', new Uint8Array([0x42]));
  const validLayout = await parseWavHeaderStreaming(
    new Blob([trailingMetadata.buffer as ArrayBuffer]),
  );
  assert.equal(validLayout?.totalSamples, 16);

  const malformedTrailingChunk = trailingMetadata.slice();
  const malformedView = new DataView(malformedTrailingChunk.buffer);
  malformedView.setUint32(wav.length + 4, 100, true);
  assert.equal(decodeNativeWavToPlanar(malformedTrailingChunk), null);
  assert.equal(
    await parseWavHeaderStreaming(new Blob([malformedTrailingChunk.buffer as ArrayBuffer])),
    null,
  );

  const duplicateData = appendWavChunk(wav, 'data', new Uint8Array([0, 0]));
  assert.equal(decodeNativeWavToPlanar(duplicateData), null);
  assert.equal(
    await parseWavHeaderStreaming(new Blob([duplicateData.buffer as ArrayBuffer])),
    null,
  );
});

test('native WAV decoding reserves planar output before allocation and releases its reservation on failure', () => {
  const bytes = makePcm16Wav(2, 16);
  const manager = new MemoryBudgetManager({
    hardLimitBytes: 128,
    targetBytes: 128,
    throttleBytes: 128,
    emergencyBytes: 128,
    audioCacheBytes: 32,
  });

  assert.throws(() => decodeNativeWavToPlanar(bytes, manager), {
    code: 'MEMORY_PRESSURE_LIMIT',
  });
  assert.equal(manager.getUsedBytes(), 0);

  const acceptedManager = new MemoryBudgetManager();
  const decoded = decodeNativeWavToPlanar(bytes, acceptedManager);
  assert.ok(decoded?.memoryReservation);
  assert.equal(decoded.memoryReservation.bytes, 16 * 4 * 3);
  assert.equal(acceptedManager.getUsedBytes(), decoded.memoryReservation.bytes);
  acceptedManager.release(decoded.memoryReservation);
  assert.equal(acceptedManager.getUsedBytes(), 0);
});

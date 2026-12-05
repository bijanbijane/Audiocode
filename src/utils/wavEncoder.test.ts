import test from 'node:test';
import assert from 'node:assert/strict';
import { encodePcm16MonoWavBytes, mixTracksToMonoPcm } from './wavEncoder';

test('mixTracksToMonoPcm mixes multi-track sources with RMS-safe scaling', () => {
  const trackA = new Float32Array([0.5, -0.5, 0.25]);
  const trackB = new Float32Array([0.5, 0.5, -0.25]);
  const mixed = mixTracksToMonoPcm([trackA, trackB]);
  assert.equal(mixed.length, 3);
  assert.ok(Math.abs(mixed[0] - 1 / Math.SQRT2) < 1e-4);
  assert.ok(Math.abs(mixed[1]) < 1e-4);
  assert.ok(Math.abs(mixed[2]) < 1e-4);
});

test('encodePcm16MonoWavBytes produces valid 16-bit PCM RIFF/WAVE header & payload length', () => {
  const pcm = new Float32Array([0, 0.5, -0.5, 1.2, -1.2]);
  const wav = encodePcm16MonoWavBytes(pcm, 48000);
  assert.equal(wav.byteLength, 44 + pcm.length * 2);

  const ascii = (start: number, len: number) =>
    String.fromCharCode(...wav.slice(start, start + len));
  assert.equal(ascii(0, 4), 'RIFF');
  assert.equal(ascii(8, 4), 'WAVE');
  assert.equal(ascii(12, 4), 'fmt ');
  assert.equal(ascii(36, 4), 'data');

  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  assert.equal(view.getUint16(20, true), 1); // PCM
  assert.equal(view.getUint16(22, true), 1); // Mono
  assert.equal(view.getUint32(24, true), 48000); // SampleRate
  assert.equal(view.getUint16(34, true), 16); // BitsPerSample
  assert.equal(view.getUint32(40, true), pcm.length * 2);
  // Clamping verification
  assert.equal(view.getInt16(44 + 3 * 2, true), 32767);
  assert.equal(view.getInt16(44 + 4 * 2, true), -32768);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { StudioAudioTransport } from './audioPlayback';
import type { AudioAsset, EphemeralDspParams, Track } from '../contracts/v1_2';

test('StudioAudioTransport exposes bounded stop/dispose contract', () => {
  const transport = new StudioAudioTransport();
  assert.equal(transport.getIsPlaying(), false);
  transport.stop();
  transport.dispose();
  assert.equal(transport.getIsPlaying(), false);
});

test('StudioAudioTransport rejects empty playback without starting', () => {
  const transport = new StudioAudioTransport();
  let ended = 0;
  transport.playBuffer(new Float32Array(0), 48_000, 0, undefined, () => {
    ended++;
  });
  assert.equal(ended, 1);
  assert.equal(transport.getIsPlaying(), false);
  transport.dispose();
});

test('StudioAudioTransport repeated stop remains idempotent', () => {
  const transport = new StudioAudioTransport();
  for (let i = 0; i < 20; i++) transport.stop();
  transport.dispose();
  transport.dispose();
  assert.equal(transport.getIsPlaying(), false);
});

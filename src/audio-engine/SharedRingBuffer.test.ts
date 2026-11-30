import test from 'node:test';
import assert from 'node:assert/strict';
import { SharedAudioRingBuffer } from './SharedRingBuffer';

test('SharedAudioRingBuffer pushes and pulls wrap-around frames with zero underruns', () => {
  const rb = new SharedAudioRingBuffer(256, 2);
  rb.setPlaying(true);

  const srcL = new Float32Array(200);
  const srcR = new Float32Array(200);
  for (let i = 0; i < 200; i++) {
    srcL[i] = i * 0.001;
    srcR[i] = -i * 0.001;
  }

  const pushed = rb.push([srcL, srcR], 200);
  assert.equal(pushed, 200);
  assert.equal(rb.availableRead(), 200);

  // Pull 128 frames (standard AudioWorklet quantum)
  const outL = new Float32Array(128);
  const outR = new Float32Array(128);
  assert.equal(rb.pull([outL, outR], 128), true);
  assert.ok(Math.abs(outL[127] - 0.127) < 1e-6);
  assert.equal(rb.getUnderrunCount(), 0);

  // Push another 150 frames (forces circular wrap-around past index 256)
  const pushed2 = rb.push([srcL, srcR], 150);
  assert.equal(pushed2, 150);

  // Pull next 128 frames across the wrap boundary
  assert.equal(rb.pull([outL, outR], 128), true);
  assert.ok(Math.abs(outL[0] - 0.128) < 1e-6);
  assert.ok(Math.abs(outL[72] - 0.0) < 1e-6); // start of second push
  assert.equal(rb.getUnderrunCount(), 0);

  // Pulling more than available consumes buffered frames and silences the missing tail.
  assert.equal(rb.pull([outL, outR], 128), false);
  assert.equal(rb.getUnderrunCount(), 1);
  assert.ok(Math.abs(outL[0] - 0.056) < 1e-6);
  assert.equal(outL[94], 0);
  assert.equal(rb.availableRead(), 0);
});

test('SharedAudioRingBuffer consumes available frames on underrun and supports ArrayBuffer controls', () => {
  const capacityFrames = 16;
  const fallback = new SharedAudioRingBuffer(capacityFrames, 1, {
    controlBuffer: new ArrayBuffer(16),
    audioBuffer: new ArrayBuffer(capacityFrames * Float32Array.BYTES_PER_ELEMENT),
  });
  assert.equal(fallback.isShared, false);
  fallback.setPlaying(true);

  const written = fallback.push([new Float32Array([0.25, 0.5, 0.75])], 3);
  assert.equal(written, 3);
  const output = new Float32Array(5).fill(1);
  assert.equal(fallback.pull([output], 5), false);
  assert.deepEqual(Array.from(output), [0.25, 0.5, 0.75, 0, 0]);
  assert.equal(fallback.availableRead(), 0);
  assert.equal(fallback.getUnderrunCount(), 1);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decideMultichannelPolicy,
  downmixWithMultichannelPolicy,
} from './MultichannelLayoutPolicy';

function tone(n: number, amp: number): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * i) / 32);
  return out;
}

test('AC-07-004: speech only on channel 3 of 4ch is preserved', () => {
  const frames = 2048;
  const planar = [
    new Float32Array(frames), // silent
    new Float32Array(frames), // silent
    new Float32Array(frames), // silent
    tone(frames, 0.4), // speech
  ];
  const decision = decideMultichannelPolicy({ channelCount: 4, channelWindows: planar });
  assert.equal(decision.selectedChannelIndex, 3);
  assert.equal(decision.policyId, 'MULTI_DOMINANT_ENERGY');
  const mono = new Float32Array(frames);
  downmixWithMultichannelPolicy(planar, frames, decision, undefined, mono);
  let energy = 0;
  for (let i = 0; i < frames; i++) energy += mono[i] * mono[i];
  assert.ok(energy > 1, 'speech energy must survive downmix');
});

test('AC-07-004: anti-phase L/R with speech on ch5 of 6ch keeps speech', () => {
  const frames = 1024;
  const left = tone(frames, 0.3);
  const right = Float32Array.from(left, (v) => -v);
  const planar = [
    left,
    right,
    new Float32Array(frames),
    new Float32Array(frames),
    new Float32Array(frames),
    tone(frames, 0.5),
  ];
  const decision = decideMultichannelPolicy({ channelCount: 6, channelWindows: planar });
  assert.equal(decision.selectedChannelIndex, 5);
  const mono = new Float32Array(frames);
  downmixWithMultichannelPolicy(planar, frames, decision, undefined, mono);
  let energy = 0;
  for (let i = 0; i < frames; i++) energy += mono[i] * mono[i];
  assert.ok(energy > 1);
});

test('AC-07-004: unknown layout without windows warns', () => {
  const d = decideMultichannelPolicy({ channelCount: 8 });
  assert.equal(d.policyId, 'MULTI_UNKNOWN_LAYOUT_WARN');
  assert.ok(d.warningEn);
});

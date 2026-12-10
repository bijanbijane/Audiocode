import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  SHORT_CLIP_MAX_SAMPLES,
  openStudioAudioSourceForAsr,
} from './audio/StudioAudioSource';

test('AC-08-003: App resolveTrackAssetAndPcm does not materialize exactSampleCount full PCM', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  const start = src.indexOf('const resolveTrackAssetAndPcm = async');
  assert.ok(start > 0, 'resolveTrackAssetAndPcm must exist');
  const end = src.indexOf('const applyHamtaToAsrTokens', start);
  const block = src.slice(start, end > start ? end : start + 2500);
  assert.match(block, /openStudioAudioSourceForAsr|StudioAudioSource/);
  assert.match(block, /SHORT_CLIP_MAX_SAMPLES/);
  // Must not request the entire asset in one streamReadRange call via exactSampleCount alone.
  assert.doesNotMatch(
    block,
    /streamReadRange\(\s*primaryAssetId,\s*0,\s*asset\.exactSampleCount/,
  );
});

test('AC-08-003: 30/60/120-minute synthetic windows stay within budget', async () => {
  const sampleRate = 16_000;
  for (const minutes of [30, 60, 120]) {
    const totalSamples = sampleRate * 60 * minutes;
    assert.ok(totalSamples > SHORT_CLIP_MAX_SAMPLES);
    const windowSize = sampleRate * 8;
    const source = await openStudioAudioSourceForAsr({
      totalSamples,
      sampleRateHz: sampleRate,
      readRemoteRange: async (_s, count) => new Float32Array(count),
    });
    await source.readRange(0, windowSize);
    await source.readRange(Math.floor(totalSamples / 2), windowSize);
    assert.equal(source.tryGetResidentPcm(), null);
    assert.ok(source.peakRetainedSamples() <= windowSize);
    assert.ok(source.peakRetainedSamples() < totalSamples / 100);
    source.dispose();
  }
});

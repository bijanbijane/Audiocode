import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateProjectOpenPreconditions,
  shouldClearWorkflowStepOverride,
} from './projectOpenPreconditions';

test('AUDIT-011: open-project requires primary asset and PCM', () => {
  const empty = evaluateProjectOpenPreconditions({
    projectName: 'p',
    sampleRate: 48000,
    assets: {},
    pcmSources: {},
    tokens: [],
    tracks: [],
  });
  assert.equal(empty.ready, false);
  if (!empty.ready) assert.equal(empty.reason, 'MISSING_PRIMARY_ASSET');

  const noPcm = evaluateProjectOpenPreconditions({
    projectName: 'p',
    sampleRate: 48000,
    assets: {
      a1: {
        id: 'a1',
        name: 'clip.wav',
        contentHash: 'h',
        container: 'wav',
        fileSizeBytes: 10,
      },
    },
    pcmSources: {},
    tokens: [],
    tracks: [{ id: 't1', name: 'Track 1' }],
  });
  assert.equal(noPcm.ready, false);
  if (!noPcm.ready) assert.equal(noPcm.reason, 'MISSING_PRIMARY_PCM');
});

test('AUDIT-011: open-project ready payload matches App composition fields', () => {
  const pcm = new Float32Array(48000);
  const ready = evaluateProjectOpenPreconditions({
    projectName: 'Episode',
    sampleRate: 48000,
    assets: {
      a1: {
        id: 'a1',
        name: 'clip.wav',
        contentHash: 'abc',
        container: 'wav',
        fileSizeBytes: 2048,
      },
    },
    pcmSources: { a1: pcm },
    tokens: [],
    tracks: [{ id: 't1', name: 'گوینده ۱' }],
  });
  assert.equal(ready.ready, true);
  if (!ready.ready) throw new Error('expected ready');
  assert.equal(ready.primaryAsset.id, 'a1');
  assert.equal(ready.durationSec, 1);
  assert.equal(ready.importStatus, 'VALIDATED');
  assert.equal(ready.isDemoFixture, false);
  assert.equal(ready.trackNameById.t1, 'گوینده ۱');
});

test('AUDIT-011: synthetic fixture marks SYNTHETIC_FIXTURE', () => {
  const pcm = new Float32Array(100);
  const ready = evaluateProjectOpenPreconditions({
    projectName: 'demo',
    sampleRate: 100,
    assets: {
      d1: {
        id: 'd1',
        name: 'demo',
        contentHash: 'x',
        container: 'synthetic-pcm',
        fileSizeBytes: 0,
      },
    },
    pcmSources: { d1: pcm },
    tokens: [],
    tracks: [],
  });
  assert.equal(ready.ready, true);
  if (ready.ready) {
    assert.equal(ready.importStatus, 'SYNTHETIC_FIXTURE');
    assert.equal(ready.isDemoFixture, true);
  }
});

test('AUDIT-011: workflow override clears when derived advances past it', () => {
  assert.equal(shouldClearWorkflowStepOverride('review', 'file'), true);
  assert.equal(shouldClearWorkflowStepOverride('file', 'review'), false);
  assert.equal(shouldClearWorkflowStepOverride('transcribe', null), false);
});

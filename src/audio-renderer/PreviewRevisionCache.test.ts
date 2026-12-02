import test from 'node:test';
import assert from 'node:assert/strict';
import { PreviewRevisionCache } from './PreviewRevisionCache';

test('preview cache is keyed by revision and snapshot identity', () => {
  const cache = new PreviewRevisionCache();
  const key = cache.makeKey({
    projectId: 'project-1',
    sourceAudioHash: 'sha256:asset',
    snapshotDigest: 'digest-a',
    timelineRevision: 3,
    acousticQualityRevision: 1,
    configDigest: 'pcm16-wav',
  });
  cache.set({
    key,
    projectId: 'project-1',
    sourceAudioHash: 'sha256:asset',
    snapshotDigest: 'digest-a',
    state: 'CURRENT',
    result: null,
  });
  assert.equal(cache.get(key)?.state, 'CURRENT');
  assert.equal(cache.makeKey({
    projectId: 'project-1',
    sourceAudioHash: 'sha256:asset',
    snapshotDigest: 'digest-b',
    timelineRevision: 3,
    acousticQualityRevision: 1,
    configDigest: 'pcm16-wav',
  }), key.replace('digest-a', 'digest-b'));
});

test('preview cache invalidates snapshot and source deterministically', () => {
  const cache = new PreviewRevisionCache();
  for (const [key, snapshotDigest] of [
    ['key-a', 'digest-a'],
    ['key-b', 'digest-b'],
  ] as const) {
    cache.set({
      key,
      projectId: 'project-1',
      sourceAudioHash: 'sha256:asset',
      snapshotDigest,
      state: 'CURRENT',
      result: null,
    });
  }
  assert.equal(cache.invalidateSnapshot('digest-a'), 1);
  assert.equal(cache.get('key-a'), null);
  assert.equal(cache.invalidateSource('sha256:asset'), 1);
  assert.equal(cache.size(), 0);
});

test('preview cache is bounded', () => {
  const cache = new PreviewRevisionCache(2);
  cache.set({ key: 'a', projectId: 'p', sourceAudioHash: 's', snapshotDigest: 'd', state: 'CURRENT', result: null });
  cache.set({ key: 'b', projectId: 'p', sourceAudioHash: 's', snapshotDigest: 'd', state: 'CURRENT', result: null });
  cache.set({ key: 'c', projectId: 'p', sourceAudioHash: 's', snapshotDigest: 'd', state: 'CURRENT', result: null });
  assert.equal(cache.size(), 2);
  assert.equal(cache.get('a'), null);
});

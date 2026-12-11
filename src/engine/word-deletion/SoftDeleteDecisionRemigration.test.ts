import test from 'node:test';
import assert from 'node:assert/strict';
import type { PersianWordToken, Track } from '../../contracts/v1_2';
import { FLICKS_PER_SECOND } from '../../contracts/timebase.contract';
import { projectTokensAfterCut } from '../timeline';
import {
  applySoftDeleteSilenceToPcm,
  buildSoftDeletePlaybackTracks,
} from './SoftDeletePlaybackTracks';
import { remigrateSoftDeleteDecisionsAfterCut } from './SoftDeleteDecisionRemigration';
import { WordDeletionService } from './WordDeletionService';

const FPS = FLICKS_PER_SECOND;

function token(
  id: string,
  trackId: string,
  startSec: number,
  endSec: number,
): PersianWordToken {
  return {
    id,
    trackId,
    speakerName: 'گوینده',
    originalText: id,
    normalizedText: id,
    displayText: id,
    range: {
      startFlicks: Math.round(startSec * FPS),
      endFlicks: Math.round(endSec * FPS),
    },
    confidence: 0.95,
    alignmentSource: 'ForcedAlignment',
  };
}

function makeTrack(endSec = 6): Track {
  return {
    id: 't1',
    name: 'Track 1',
    speakerLabel: 'گوینده',
    syncGroupId: null,
    muted: false,
    solo: false,
    gainDb: 0,
    pan: 0,
    clips: [
      {
        id: 'c1',
        assetId: 'asset-1',
        trackId: 't1',
        kind: 'speech',
        timelineRange: { startFlicks: 0, endFlicks: Math.round(endSec * FPS) },
        sourceStartFlicks: 0,
        fadeInMs: 0,
        fadeOutMs: 0,
        gainDb: 0,
        muted: false,
      },
    ],
  };
}

test('remigration supersedes ACTIVE soft-delete when hard cut removes the token', () => {
  const tokens = [token('w1', 't1', 1, 1.5), token('w2', 't1', 3, 3.5)];
  const service = new WordDeletionService({
    projectId: 'p1',
    sourceAssetId: 'asset-1',
    sourceAudioHash: 'sha256:source',
    transcriptRevision: 'tr-1',
    timelineRevision: 1,
  });
  assert.equal(service.deleteTokens({ tokens, tokenIds: ['w1'] }).ok, true);

  // Cut removes most of w1 (>=45% overlap) from the timeline token list.
  const afterTokens = projectTokensAfterCut(
    tokens,
    [makeTrack()],
    't1',
    {
      startFlicks: Math.round(0.9 * FPS),
      endFlicks: Math.round(1.6 * FPS),
    },
    'sync-locked-ripple-cut',
    'track',
  );
  assert.equal(
    afterTokens.some((t) => t.id === 'w1'),
    false,
  );

  const remigrated = remigrateSoftDeleteDecisionsAfterCut({
    decisions: service.getDecisions(),
    afterTokens,
  });
  assert.equal(remigrated.changed, true);
  assert.deepEqual(remigrated.droppedActiveTokenIds, ['w1']);
  const w1Decision = remigrated.decisions.find((d) => d.originalTokenId === 'w1');
  assert.ok(w1Decision);
  assert.equal(w1Decision!.state, 'SUPERSEDED');
  assert.ok(
    w1Decision!.quality.warnings.includes('SUPERSEDED_BY_HARD_CUT_TOKEN_REMOVED'),
  );

  service.replaceDecisions(remigrated.decisions);
  assert.doesNotThrow(() => service.buildProjection(afterTokens));
  assert.deepEqual(service.buildProjection(afterTokens).deletedTokenIds, []);
});

test('remigration keeps soft-delete for survivors after an earlier ripple cut', () => {
  const tokens = [token('w1', 't1', 1, 1.5), token('w2', 't1', 3, 3.5)];
  const afterTokens = projectTokensAfterCut(
    tokens,
    [makeTrack()],
    't1',
    {
      startFlicks: Math.round(1.8 * FPS),
      endFlicks: Math.round(2.8 * FPS),
    },
    'sync-locked-ripple-cut',
    'track',
  );
  const service = new WordDeletionService({
    projectId: 'p1',
    sourceAssetId: 'asset-1',
    sourceAudioHash: 'sha256:source',
    transcriptRevision: 'tr-1',
    timelineRevision: 1,
  });
  assert.equal(service.deleteTokens({ tokens: afterTokens, tokenIds: ['w2'] }).ok, true);

  const remigrated = remigrateSoftDeleteDecisionsAfterCut({
    decisions: service.getDecisions(),
    afterTokens,
  });
  assert.equal(remigrated.changed, false);
  assert.equal(
    remigrated.decisions.find((d) => d.originalTokenId === 'w2')?.state,
    'ACTIVE',
  );
});

test('playback skips orphan ACTIVE soft-deletes instead of cutting at sourceRange', () => {
  const tokens = [token('w1', 't1', 1, 1.5), token('w2', 't1', 3, 3.5)];
  const service = new WordDeletionService({
    projectId: 'p1',
    sourceAssetId: 'asset-1',
    sourceAudioHash: 'sha256:source',
    transcriptRevision: 'tr-1',
    timelineRevision: 1,
  });
  assert.equal(service.deleteTokens({ tokens, tokenIds: ['w1'] }).ok, true);
  const tracks = [makeTrack()];
  const afterTokens = tokens.filter((t) => t.id !== 'w1');

  const orphanPlayback = buildSoftDeletePlaybackTracks({
    tracks,
    decisions: service.getDecisions(),
    tokens: afterTokens,
  });
  assert.equal(
    orphanPlayback[0]!.clips.some((c) => c.kind === 'room-tone-fill'),
    false,
  );

  const remigrated = remigrateSoftDeleteDecisionsAfterCut({
    decisions: service.getDecisions(),
    afterTokens,
  });
  const pcm = new Float32Array(60);
  pcm.fill(0.4);
  const silenced = applySoftDeleteSilenceToPcm({
    pcm,
    sampleRate: 10,
    decisions: remigrated.decisions,
    tokens: afterTokens,
  });
  assert.ok(Math.abs(silenced[12]! - 0.4) < 1e-6);
});

test('App cut path remigrates soft-delete decisions', async () => {
  const { readFile } = await import('node:fs/promises');
  const appSrc = await readFile(new URL('../../App.tsx', import.meta.url), 'utf8');
  assert.equal(appSrc.includes('remigrateSoftDeleteDecisionsAfterCut'), true);
  assert.equal(appSrc.includes('beforeWordDeletionDecisions'), true);
  const cutBody = appSrc.slice(
    appSrc.indexOf('const executeSynchronizedCut'),
    appSrc.indexOf('const handleAcceptRecommendation'),
  );
  assert.equal(cutBody.includes('remigrateSoftDeleteDecisionsAfterCut'), true);
});

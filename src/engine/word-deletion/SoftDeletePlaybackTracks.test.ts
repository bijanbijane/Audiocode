import test from 'node:test';
import assert from 'node:assert/strict';
import type { PersianWordToken, Track } from '../../contracts/v1_2';
import { FLICKS_PER_SECOND } from '../../contracts/timebase.contract';
import { cloneTracks, computeTimelineDurationFlicks } from '../timeline';
import { WordDeletionService } from './WordDeletionService';
import {
  applySoftDeleteSilenceToPcm,
  buildSoftDeletePlaybackTracks,
  softDeletePlaybackNeedsRewrite,
} from './SoftDeletePlaybackTracks';
import { secondsToFlicks } from '../timebase';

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

function makeTrack(): Track {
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
        timelineRange: { startFlicks: 0, endFlicks: Math.round(4 * FPS) },
        sourceStartFlicks: 0,
        fadeInMs: 0,
        fadeOutMs: 0,
        gainDb: 0,
        muted: false,
      },
    ],
  };
}

test('no active decisions returns cloned tracks without rewrite', () => {
  const tracks = [makeTrack()];
  assert.equal(softDeletePlaybackNeedsRewrite([]), false);
  const playback = buildSoftDeletePlaybackTracks({ tracks, decisions: [] });
  assert.notEqual(playback, tracks);
  assert.deepEqual(playback, cloneTracks(tracks));
});

test('active soft-delete inserts room-tone fill and preserves timeline duration', () => {
  const tokens = [token('w1', 't1', 1, 1.5), token('w2', 't1', 1.5, 2)];
  const tracks = [makeTrack()];
  const service = new WordDeletionService({
    projectId: 'project-1',
    sourceAssetId: 'asset-1',
    sourceAudioHash: 'sha256:source',
    transcriptRevision: 'tr-1',
    timelineRevision: 1,
    nowMs: () => 1_700_000_000_000,
  });
  assert.equal(service.deleteTokens({ tokens, tokenIds: ['w1'] }).ok, true);
  const decisions = service.getDecisions();
  assert.equal(softDeletePlaybackNeedsRewrite(decisions), true);

  const beforeDur = computeTimelineDurationFlicks(tracks);
  const persistedBefore = JSON.stringify(tracks);
  const playback = buildSoftDeletePlaybackTracks({ tracks, decisions });

  assert.equal(JSON.stringify(tracks), persistedBefore);
  assert.equal(computeTimelineDurationFlicks(playback), beforeDur);
  assert.ok(playback[0].clips.some((clip) => clip.kind === 'room-tone-fill'));
  assert.notEqual(JSON.stringify(playback[0].clips), JSON.stringify(tracks[0].clips));
});

test('restored decisions no longer rewrite playback clips', () => {
  const tokens = [token('w1', 't1', 1, 1.5)];
  const tracks = [makeTrack()];
  const service = new WordDeletionService({
    projectId: 'project-1',
    sourceAssetId: 'asset-1',
    sourceAudioHash: 'sha256:source',
    transcriptRevision: 'tr-1',
    timelineRevision: 1,
    nowMs: () => 1_700_000_000_000,
  });
  assert.equal(service.deleteTokens({ tokens, tokenIds: ['w1'] }).ok, true);
  assert.equal(service.restoreTokens({ tokens, tokenIds: ['w1'], expectedRevision: 2 }).ok, true);

  const playback = buildSoftDeletePlaybackTracks({
    tracks,
    decisions: service.getDecisions(),
  });
  assert.equal(softDeletePlaybackNeedsRewrite(service.getDecisions()), false);
  assert.ok(playback[0].clips.every((clip) => clip.kind === 'speech'));
  assert.deepEqual(playback[0].clips, tracks[0].clips);
});

test('multiple soft-deletes remain non-destructive to persisted tracks', () => {
  const tokens = [
    token('w1', 't1', 0.5, 1),
    token('w2', 't1', 1.5, 2),
    token('w3', 't1', 2.5, 3),
  ];
  const tracks = [makeTrack()];
  const service = new WordDeletionService({
    projectId: 'project-1',
    sourceAssetId: 'asset-1',
    sourceAudioHash: 'sha256:source',
    transcriptRevision: 'tr-1',
    timelineRevision: 1,
    nowMs: () => 1_700_000_000_000,
  });
  assert.equal(service.deleteTokens({ tokens, tokenIds: ['w1', 'w3'] }).ok, true);
  const persisted = JSON.stringify(tracks);
  const playback = buildSoftDeletePlaybackTracks({
    tracks,
    decisions: service.getDecisions(),
  });
  assert.equal(JSON.stringify(tracks), persisted);
  const fills = playback[0].clips.filter((clip) => clip.kind === 'room-tone-fill');
  assert.ok(fills.length >= 2);
});

test('applySoftDeleteSilenceToPcm zeroes deleted ranges without mutating source', () => {
  const sampleRate = 10;
  const pcm = new Float32Array([0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0]);
  const tokens = [token('w1', 't1', 0.2, 0.5)];
  const service = new WordDeletionService({
    projectId: 'project-1',
    sourceAssetId: 'asset-1',
    sourceAudioHash: 'sha256:source',
    transcriptRevision: 'tr-1',
    timelineRevision: 1,
    nowMs: () => 1_700_000_000_000,
  });
  // Force decision sourceRange to match the synthetic 0.2s..0.5s window at 10 Hz.
  assert.equal(service.deleteTokens({ tokens, tokenIds: ['w1'] }).ok, true);
  const decisions = service.getDecisions().map((decision) => ({
    ...decision,
    sourceRange: {
      startFlicks: secondsToFlicks(0.2),
      endFlicks: secondsToFlicks(0.5),
    },
  }));

  const silenced = applySoftDeleteSilenceToPcm({ pcm, sampleRate, decisions });
  assert.notEqual(silenced, pcm);
  assert.ok(Math.abs(pcm[2] - 0.3) < 1e-6);
  assert.equal(silenced[2], 0);
  assert.equal(silenced[3], 0);
  assert.equal(silenced[4], 0);
  assert.ok(Math.abs(silenced[1]! - 0.2) < 1e-6);
  assert.ok(Math.abs(silenced[5]! - 0.6) < 1e-6);
});

test('applySoftDeleteSilenceToPcm is a no-op without active decisions', () => {
  const pcm = new Float32Array([0.1, 0.2, 0.3]);
  const out = applySoftDeleteSilenceToPcm({
    pcm,
    sampleRate: 48_000,
    decisions: [],
  });
  assert.equal(out, pcm);
});

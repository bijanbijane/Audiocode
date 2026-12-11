/**
 * Soft-delete vs audio-cut independence contract.
 *
 * Mark Deleted updates WordDeletionDecision state only.
 * Ripple / Room Tone remain the sole clip-EDL mutation path.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import type { PersianWordToken, Track } from '../../contracts/v1_2';
import { FLICKS_PER_SECOND } from '../../contracts/timebase.contract';
import {
  applySyncSafeCut,
  cloneTracks,
  projectTokensAfterCut,
  TimelineHistoryManager,
} from '../timeline';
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

function domain(tokens: readonly PersianWordToken[]) {
  return new WordDeletionService({
    projectId: 'project-1',
    sourceAssetId: 'asset-1',
    sourceAudioHash: 'sha256:source',
    transcriptRevision: 'tr-1',
    timelineRevision: 1,
    nowMs: () => 1_700_000_000_000,
  });
}

test('soft-delete leaves tracks, pcm identity, and token ranges unchanged', () => {
  const tokens = [token('w1', 't1', 1, 1.5), token('w2', 't1', 1.5, 2)];
  const tracks = [makeTrack()];
  const pcmBefore = new Float32Array([0.1, 0.2, 0.3]);
  const pcmSources = { 'asset-1': pcmBefore };
  const service = domain(tokens);

  const beforeTokenSnapshot = tokens.map((tok) => ({
    id: tok.id,
    start: tok.range.startFlicks,
    end: tok.range.endFlicks,
    displayText: tok.displayText,
  }));
  const beforeTracksJson = JSON.stringify(tracks);

  const deleted = service.deleteTokens({ tokens, tokenIds: ['w1'], expectedRevision: 1 });
  assert.equal(deleted.ok, true);

  assert.deepEqual(
    tokens.map((tok) => ({
      id: tok.id,
      start: tok.range.startFlicks,
      end: tok.range.endFlicks,
      displayText: tok.displayText,
    })),
    beforeTokenSnapshot,
  );
  assert.equal(JSON.stringify(tracks), beforeTracksJson);
  assert.equal(pcmSources['asset-1'], pcmBefore);
  assert.deepEqual(service.buildProjection(tokens).deletedTokenIds, ['w1']);
});

test('restore soft-delete flips decision without inventing audio edits', () => {
  const tokens = [token('w1', 't1', 1, 1.5), token('w2', 't1', 1.5, 2)];
  const tracks = [makeTrack()];
  const tracksJson = JSON.stringify(tracks);
  const service = domain(tokens);

  assert.equal(service.deleteTokens({ tokens, tokenIds: ['w1'] }).ok, true);
  const afterDeleteTracks = JSON.stringify(tracks);
  assert.equal(afterDeleteTracks, tracksJson);

  const restored = service.restoreTokens({ tokens, tokenIds: ['w1'], expectedRevision: 2 });
  assert.equal(restored.ok, true);
  assert.deepEqual(service.buildProjection(tokens).deletedTokenIds, []);
  assert.equal(tokens[0].id, 'w1');
  assert.equal(tokens[0].range.startFlicks, Math.round(1 * FPS));
  assert.equal(JSON.stringify(tracks), tracksJson);
});

test('audio cut still mutates clip EDL while soft-delete does not', () => {
  const tokens = [token('w1', 't1', 1, 1.5), token('w2', 't1', 1.5, 2)];
  const tracks = [makeTrack()];
  const service = domain(tokens);

  assert.equal(service.deleteTokens({ tokens, tokenIds: ['w1'] }).ok, true);
  const tracksAfterSoftDelete = cloneTracks(tracks);

  const cutRange = tokens[0].range;
  const cutTracks = applySyncSafeCut(tracks, 't1', cutRange, 'sync-locked-ripple-cut');
  const cutTokens = projectTokensAfterCut(
    tokens,
    tracks,
    't1',
    cutRange,
    'sync-locked-ripple-cut',
  );

  assert.notEqual(JSON.stringify(cutTracks), JSON.stringify(tracksAfterSoftDelete));
  assert.ok(cutTracks[0].clips.length >= 1);
  // Soft-deleted token remains addressable by id in the pre-cut token list.
  assert.ok(tokens.some((tok) => tok.id === 'w1'));
  // Audio cut may remove or shift overlapping tokens — that path is independent.
  assert.ok(Array.isArray(cutTokens));
});

test('timeline history accepts transcript-soft-delete without track drift', () => {
  const tokens = [token('w1', 't1', 1, 1.5)];
  const tracks = [makeTrack()];
  const service = domain(tokens);
  const beforeSnapshot = service.createSnapshot(tokens);
  assert.equal(service.deleteTokens({ tokens, tokenIds: ['w1'] }).ok, true);
  const afterSnapshot = service.createSnapshot(tokens);

  const history = new TimelineHistoryManager();
  history.commitTransaction({
    coalescingKey: 'word-soft-delete:w1',
    type: 'transcript-soft-delete',
    description: 'علامت حذف واژه (بدون تغییر صوت)',
    beforeTracks: tracks,
    afterTracks: tracks,
    beforeTokens: tokens,
    afterTokens: tokens,
    beforeRecommendations: [],
    afterRecommendations: [],
    beforeWordDeletionSnapshotDigest: beforeSnapshot.integrityDigest,
    afterWordDeletionSnapshotDigest: afterSnapshot.integrityDigest,
    wordDeletionOperationId: afterSnapshot.snapshotId,
  });

  assert.equal(history.canUndo(), true);
  const undone = history.undo();
  assert.ok(undone);
  assert.equal(undone.type, 'transcript-soft-delete');
  assert.equal(JSON.stringify(undone.beforeTracks), JSON.stringify(undone.afterTracks));
  assert.equal(undone.wordDeletionOperationId, afterSnapshot.snapshotId);
});

test('App soft-delete handlers no longer couple to applySyncSafeCut', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const appSrc = readFileSync(join(here, '../../App.tsx'), 'utf8');

  const deleteWordStart = appSrc.indexOf('const handleDeleteWord = async');
  const restoreWordStart = appSrc.indexOf('const handleRestoreWord = async');
  const deleteSelectedStart = appSrc.indexOf('const handleDeleteSelectedWords = async');
  const cutSelectedStart = appSrc.indexOf('const handleCutSelectedWords =');

  assert.ok(deleteWordStart > 0);
  assert.ok(restoreWordStart > deleteWordStart);
  assert.ok(deleteSelectedStart > restoreWordStart);
  assert.ok(cutSelectedStart > deleteSelectedStart);

  const deleteWordBody = appSrc.slice(deleteWordStart, restoreWordStart);
  const restoreWordBody = appSrc.slice(restoreWordStart, deleteSelectedStart);
  const deleteSelectedBody = appSrc.slice(deleteSelectedStart, cutSelectedStart);

  assert.equal(deleteWordBody.includes('applySyncSafeCut'), false);
  assert.equal(deleteWordBody.includes('projectTokensAfterCut'), false);
  assert.equal(deleteWordBody.includes('planPrecisionWordCut'), false);
  assert.equal(deleteWordBody.includes("type: 'transcript-soft-delete'"), true);

  assert.equal(restoreWordBody.includes('applySyncSafeCut'), false);
  assert.equal(restoreWordBody.includes("type: 'transcript-soft-delete'"), true);

  assert.equal(deleteSelectedBody.includes('applySyncSafeCut'), false);
  assert.equal(deleteSelectedBody.includes('projectTokensAfterCut'), false);
  assert.equal(deleteSelectedBody.includes('planPrecisionWordCut'), false);
  assert.equal(deleteSelectedBody.includes("type: 'transcript-soft-delete'"), true);

  // Audio cut path remains available and separate (precision planner → synchronized cut).
  const cutBody = appSrc.slice(cutSelectedStart, cutSelectedStart + 2400);
  assert.equal(cutBody.includes('planPrecisionMultiWordCut'), true);
  assert.equal(cutBody.includes('executeSynchronizedCut'), true);

  // Playback uses ephemeral soft-delete tracks, not persisted tracks alone.
  assert.equal(appSrc.includes('buildSoftDeletePlaybackTracks'), true);
  assert.equal(appSrc.includes('softDeletePlaybackTracks'), true);
  assert.equal(appSrc.includes('tracks: softDeletePlaybackTracks'), true);
});

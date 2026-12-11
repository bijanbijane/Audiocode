import test from 'node:test';
import assert from 'node:assert/strict';
import type { PersianWordToken, Track } from '../../contracts/v1_2';
import { FLICKS_PER_SECOND } from '../../contracts/timebase.contract';
import { projectTokensAfterCut } from '../timeline';
import { applySoftDeleteSilenceToPcm, buildSoftDeletePlaybackTracks } from './SoftDeletePlaybackTracks';
import { WordDeletionService } from './WordDeletionService';
import { buildSoftDeleteWaveformOverlays } from './SoftDeleteWaveformOverlay';
import {
  getTokenSourceRange,
  getTokenTimelineRange,
  rewriteTokenTimelineRange,
} from './tokenTimebases';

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

test('rewriteTokenTimelineRange freezes source while shifting timeline', () => {
  const tok = token('w2', 't1', 3, 3.5);
  const rewritten = rewriteTokenTimelineRange(tok, {
    startFlicks: Math.round(2 * FPS),
    endFlicks: Math.round(2.5 * FPS),
  });
  assert.equal(getTokenTimelineRange(rewritten).startFlicks, Math.round(2 * FPS));
  assert.equal(getTokenSourceRange(rewritten).startFlicks, Math.round(3 * FPS));
  assert.equal(getTokenSourceRange(rewritten).endFlicks, Math.round(3.5 * FPS));
});

test('ripple cut preserves sourceRange while shifting later token timeline ranges', () => {
  const tokens = [token('w1', 't1', 1, 1.5), token('w2', 't1', 3, 3.5)];
  const tracks = [makeTrack()];
  const cutRange = {
    startFlicks: Math.round(1.8 * FPS),
    endFlicks: Math.round(2.8 * FPS),
  };
  const projected = projectTokensAfterCut(
    tokens,
    tracks,
    't1',
    cutRange,
    'sync-locked-ripple-cut',
    'track',
  );
  const w2 = projected.find((t) => t.id === 'w2');
  assert.ok(w2);
  assert.equal(getTokenSourceRange(w2!).startFlicks, Math.round(3 * FPS));
  assert.equal(getTokenSourceRange(w2!).endFlicks, Math.round(3.5 * FPS));
  assert.equal(getTokenTimelineRange(w2!).startFlicks, Math.round(2 * FPS));
  assert.equal(getTokenTimelineRange(w2!).endFlicks, Math.round(2.5 * FPS));
});

test('soft-delete after ripple cut binds decision to sourceRange and projects cleanly', () => {
  const tokens = [token('w1', 't1', 1, 1.5), token('w2', 't1', 3, 3.5)];
  const tracks = [makeTrack()];
  const cutRange = {
    startFlicks: Math.round(1.8 * FPS),
    endFlicks: Math.round(2.8 * FPS),
  };
  const projected = projectTokensAfterCut(
    tokens,
    tracks,
    't1',
    cutRange,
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
  assert.equal(service.deleteTokens({ tokens: projected, tokenIds: ['w2'] }).ok, true);
  const decision = service.getDecisions().find((d) => d.originalTokenId === 'w2');
  assert.ok(decision);
  assert.equal(decision!.sourceRange.startFlicks, Math.round(3 * FPS));
  assert.equal(decision!.sourceRange.endFlicks, Math.round(3.5 * FPS));

  const projection = service.buildProjection(projected);
  const silence = projection.segments.find((s) => s.kind === 'silence');
  assert.ok(silence);
  assert.equal(silence!.sourceStartFlicks, Math.round(3 * FPS));
  assert.equal(silence!.sourceEndFlicks, Math.round(3.5 * FPS));
  assert.equal(
    silence!.effectiveEndFlicks - silence!.effectiveStartFlicks,
    Math.round(0.5 * FPS),
  );

  const overlays = buildSoftDeleteWaveformOverlays({
    tokens: projected,
    deletedWordTokenIds: ['w2'],
  });
  assert.equal(overlays.length, 1);
  assert.ok(Math.abs(overlays[0]!.startSec - 2) < 1e-9);
  assert.ok(Math.abs(overlays[0]!.endSec - 2.5) < 1e-9);
});

test('PCM silence uses sourceRange even when timeline has shifted', () => {
  const tokens = [token('w1', 't1', 1, 1.5), token('w2', 't1', 3, 3.5)];
  const tracks = [makeTrack()];
  const projected = projectTokensAfterCut(
    tokens,
    tracks,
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
  assert.equal(service.deleteTokens({ tokens: projected, tokenIds: ['w2'] }).ok, true);

  // 10 Hz → sample index = seconds * 10. Source window 3.0s..3.5s → samples 30..35.
  const sampleRate = 10;
  const pcm = new Float32Array(60);
  for (let i = 0; i < pcm.length; i++) pcm[i] = 0.4;
  const silenced = applySoftDeleteSilenceToPcm({
    pcm,
    sampleRate,
    decisions: service.getDecisions(),
  });
  for (let i = 30; i < 35; i++) {
    assert.equal(silenced[i], 0);
  }
  assert.ok(Math.abs(silenced[29]! - 0.4) < 1e-6);
  assert.ok(Math.abs(silenced[35]! - 0.4) < 1e-6);

  const playback = buildSoftDeletePlaybackTracks({
    tracks,
    decisions: service.getDecisions(),
    tokens: projected,
  });
  // Timeline silence should land at shifted 2.0s..2.5s, not original 3.0s.
  const speechClips = playback[0]!.clips.filter((c) => c.kind === 'speech');
  const roomTone = playback[0]!.clips.filter((c) => c.kind === 'room-tone-fill');
  assert.ok(roomTone.length >= 1);
  assert.ok(speechClips.length >= 1);
  const fill = roomTone[0]!;
  assert.equal(fill.timelineRange.startFlicks, Math.round(2 * FPS));
  assert.equal(fill.timelineRange.endFlicks, Math.round(2.5 * FPS));
});

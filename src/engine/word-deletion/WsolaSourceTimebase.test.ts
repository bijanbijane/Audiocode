import test from 'node:test';
import assert from 'node:assert/strict';
import type { PersianWordToken, Track } from '../../contracts/v1_2';
import { FLICKS_PER_SECOND } from '../../contracts/timebase.contract';
import {
  applyWsolaTimeStretchToSelectedTokens,
  attenuateBreathsAndCoughsInAudio,
} from '../persianAsrTranscriber';
import { projectTokensAfterCut } from '../timeline';
import { rebaseSoftDeleteDecisionsToTokenSources } from './SoftDeleteDecisionRemigration';
import { WordDeletionService } from './WordDeletionService';
import { getTokenSourceRange, getTokenTimelineRange } from './tokenTimebases';

const FPS = FLICKS_PER_SECOND;
const SAMPLE_RATE = 16000;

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

function makeTrack(endSec = 8): Track {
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

test('WSOLA after ripple cut stretches source PCM window, not shifted timeline window', () => {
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
  const w2 = projected.find((t) => t.id === 'w2')!;
  assert.equal(getTokenTimelineRange(w2).startFlicks, Math.round(2 * FPS));
  assert.equal(getTokenSourceRange(w2).startFlicks, Math.round(3 * FPS));

  const pcm = new Float32Array(SAMPLE_RATE * 5);
  pcm.fill(0.1);
  // Marker only in source window 3.0s..3.5s
  const markerStart = Math.floor(3.0 * SAMPLE_RATE);
  const markerEnd = Math.floor(3.5 * SAMPLE_RATE);
  for (let i = markerStart; i < markerEnd; i++) pcm[i] = 0.9;

  const result = applyWsolaTimeStretchToSelectedTokens({
    pcm,
    sampleRate: SAMPLE_RATE,
    tokens: projected,
    tracks,
    targetTrackId: 't1',
    selectedTokenIds: ['w2'],
    tempoRatio: 0.5,
  });

  assert.ok(result.stretchedPcm.length > pcm.length);
  // Timeline-shifted window (~2.0s) must not be the stretch origin: samples there stay quiet.
  assert.ok(Math.abs(result.stretchedPcm[Math.floor(2.1 * SAMPLE_RATE)]! - 0.1) < 1e-5);

  const stretchedW2 = result.updatedTokens.find((t) => t.id === 'w2')!;
  assert.ok(stretchedW2.sourceRange);
  const beforeDur =
    getTokenSourceRange(w2).endFlicks - getTokenSourceRange(w2).startFlicks;
  const afterDur =
    getTokenSourceRange(stretchedW2).endFlicks -
    getTokenSourceRange(stretchedW2).startFlicks;
  assert.ok(afterDur > beforeDur);
});

test('WSOLA rebases soft-delete decision sourceRange onto stretched token', () => {
  const tokens = [token('w1', 't1', 1, 1.5), token('w2', 't1', 3, 3.5)];
  const service = new WordDeletionService({
    projectId: 'p1',
    sourceAssetId: 'asset-1',
    sourceAudioHash: 'sha256:source',
    transcriptRevision: 'tr-1',
    timelineRevision: 1,
  });
  assert.equal(service.deleteTokens({ tokens, tokenIds: ['w2'] }).ok, true);

  const pcm = new Float32Array(SAMPLE_RATE * 5);
  pcm.fill(0.2);
  const stretched = applyWsolaTimeStretchToSelectedTokens({
    pcm,
    sampleRate: SAMPLE_RATE,
    tokens,
    tracks: [makeTrack()],
    targetTrackId: 't1',
    selectedTokenIds: ['w2'],
    tempoRatio: 0.5,
  });

  const rebased = rebaseSoftDeleteDecisionsToTokenSources({
    decisions: service.getDecisions(),
    tokens: stretched.updatedTokens,
  });
  assert.equal(rebased.changed, true);
  const decision = rebased.decisions.find((d) => d.originalTokenId === 'w2')!;
  const tok = stretched.updatedTokens.find((t) => t.id === 'w2')!;
  assert.equal(decision.sourceRange.startFlicks, getTokenSourceRange(tok).startFlicks);
  assert.equal(decision.sourceRange.endFlicks, getTokenSourceRange(tok).endFlicks);

  service.replaceDecisions(rebased.decisions);
  assert.doesNotThrow(() => service.buildProjection(stretched.updatedTokens));
});

test('breath attenuation falls back to source gaps after ripple cut', () => {
  const tokens = [token('w1', 't1', 1, 1.2), token('w2', 't1', 3, 3.2)];
  const projected = projectTokensAfterCut(
    tokens,
    [makeTrack()],
    't1',
    {
      startFlicks: Math.round(1.5 * FPS),
      endFlicks: Math.round(2.5 * FPS),
    },
    'sync-locked-ripple-cut',
    'track',
  );
  const pcm = new Float32Array(SAMPLE_RATE * 4);
  pcm.fill(0.4);
  for (let i = Math.floor(2.8 * SAMPLE_RATE); i < Math.floor(3.0 * SAMPLE_RATE); i++) {
    pcm[i] = 0.8;
  }

  const result = attenuateBreathsAndCoughsInAudio({
    pcm,
    roomToneSample: new Float32Array(1024),
    sampleRate: SAMPLE_RATE,
    tokens: projected,
    trackId: 't1',
  });
  assert.equal(result.processedPcm.length, pcm.length);
  assert.notEqual(result.processedPcm, pcm);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import type { PersianWordToken } from '../../contracts/v1_2';
import { FLICKS_PER_SECOND } from '../../contracts/timebase.contract';
import { WordDeletionService } from './WordDeletionService';
import {
  applySoftDeleteEngine03SilenceToPcm,
  buildSoftDeleteEngine03RenderPlan,
  listSoftDeleteSilenceSourceRanges,
} from './SoftDeleteRenderSegments';

const FPS = FLICKS_PER_SECOND;
const SAMPLE_RATE = 10;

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

test('projection silence segments preserve effective duration (not ripple)', () => {
  const tokens = [token('w1', 't1', 1, 1.5), token('w2', 't1', 1.5, 2)];
  const service = new WordDeletionService({
    projectId: 'p1',
    sourceAssetId: 'a1',
    sourceAudioHash: 'sha256:a1',
    transcriptRevision: 'tr-1',
    timelineRevision: 1,
  });
  assert.equal(service.deleteTokens({ tokens, tokenIds: ['w1'] }).ok, true);
  const projection = service.buildProjection(tokens);
  const silenced = projection.segments.find((s) => s.kind === 'silence');
  assert.ok(silenced);
  assert.equal(silenced!.retained, false);
  assert.equal(
    silenced!.effectiveEndFlicks - silenced!.effectiveStartFlicks,
    silenced!.sourceEndFlicks - silenced!.sourceStartFlicks,
  );
  const retainedAfter = projection.segments.find(
    (s) => s.kind === 'retained' && s.originalTokenIds.includes('w2'),
  );
  assert.ok(retainedAfter);
  // Effective timeline still advances through the silenced word.
  assert.ok(retainedAfter!.effectiveStartFlicks >= silenced!.effectiveEndFlicks);
});

test('Engine03 soft-delete plan keeps output duration equal to source', () => {
  const tokens = [token('w1', 't1', 0.2, 0.5), token('w2', 't1', 0.5, 0.8)];
  const service = new WordDeletionService({
    projectId: 'p1',
    sourceAssetId: 'a1',
    sourceAudioHash: 'sha256:a1',
    transcriptRevision: 'tr-1',
    timelineRevision: 1,
  });
  assert.equal(service.deleteTokens({ tokens, tokenIds: ['w1'] }).ok, true);
  const projection = service.buildProjection(tokens);
  const totalSourceSamples = 20; // 2.0s @ 10 Hz
  const plan = buildSoftDeleteEngine03RenderPlan({
    projection,
    trackId: 't1',
    sampleRate: SAMPLE_RATE,
    totalSourceSamples,
  });

  assert.equal(plan.expectedOutputSamples, totalSourceSamples);
  assert.equal(plan.totalSourceSamples, totalSourceSamples);
  assert.ok(plan.silenceSampleCount > 0);
  assert.equal(plan.retainedSampleCount + plan.silenceSampleCount, totalSourceSamples);
  assert.ok(plan.segments.every((s) => s.outputStartSample === s.sourceStartSample));
  assert.ok(plan.segments.every((s) => s.outputEndSample === s.sourceEndSample));

  const silenceRanges = listSoftDeleteSilenceSourceRanges(projection);
  assert.equal(silenceRanges.length, 1);
  assert.equal(silenceRanges[0]!.tokenIds[0], 'w1');
});

test('Engine03 silence application zeros soft-deleted samples without mutating source', () => {
  const tokens = [token('w1', 't1', 0.2, 0.5)];
  const service = new WordDeletionService({
    projectId: 'p1',
    sourceAssetId: 'a1',
    sourceAudioHash: 'sha256:a1',
    transcriptRevision: 'tr-1',
    timelineRevision: 1,
  });
  assert.equal(service.deleteTokens({ tokens, tokenIds: ['w1'] }).ok, true);
  const projection = service.buildProjection(tokens);
  const pcm = new Float32Array(20);
  for (let i = 0; i < pcm.length; i++) pcm[i] = 0.5;
  const plan = buildSoftDeleteEngine03RenderPlan({
    projection,
    trackId: 't1',
    sampleRate: SAMPLE_RATE,
    totalSourceSamples: pcm.length,
  });
  const silenced = applySoftDeleteEngine03SilenceToPcm({ pcm, plan });
  assert.notEqual(silenced, pcm);
  assert.ok(pcm.every((v) => v === 0.5));
  assert.equal(silenced.length, pcm.length);

  const silenceSeg = plan.segments.find((s) => s.kind === 'silence');
  assert.ok(silenceSeg);
  for (let i = silenceSeg!.sourceStartSample; i < silenceSeg!.sourceEndSample; i++) {
    assert.equal(silenced[i], 0);
  }
  assert.equal(silenced[0], 0.5);
});

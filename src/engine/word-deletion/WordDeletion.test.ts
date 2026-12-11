import test from 'node:test';
import assert from 'node:assert/strict';
import type { PersianWordToken } from '../../contracts/v1_2';
import { FLICKS_PER_SECOND } from '../../contracts/timebase.contract';
import { WordDeletionService } from './WordDeletionService';
import { buildWordDeletionProjection } from './WordDeletionProjection';
import {
  validateWordDeletionSnapshot,
  createWordDeletionSnapshot,
} from './WordDeletionSnapshot';
import { WordDeletionDomainError } from './WordDeletionTypes';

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
      startFlicks: Math.round(startSec * FLICKS_PER_SECOND),
      endFlicks: Math.round(endSec * FLICKS_PER_SECOND),
    },
    confidence: 0.95,
    alignmentSource: 'ForcedAlignment',
  };
}

function service(tokens: readonly PersianWordToken[]) {
  return new WordDeletionService({
    projectId: 'project-1',
    sourceAssetId: 'asset-1',
    sourceAudioHash: 'sha256:source',
    transcriptRevision: 'tr-1',
    timelineRevision: 1,
    nowMs: () => 1_700_000_000_000,
  });
}

test('word deletion preserves token identity and produces deterministic projection', () => {
  const tokens = [token('w1', 't1', 1, 1.5), token('w2', 't1', 1.5, 2)];
  const domain = service(tokens);

  const deleted = domain.deleteTokens({ tokens, tokenIds: ['w1'], expectedRevision: 1 });
  assert.equal(deleted.ok, true);
  if (deleted.ok !== true) throw new Error('expected success');

  assert.equal(tokens[0].id, 'w1');
  assert.equal(tokens[0].range.startFlicks, Math.round(1 * FLICKS_PER_SECOND));
  assert.deepEqual(
    domain.buildProjection(tokens).deletedTokenIds,
    ['w1'],
  );

  const restored = domain.restoreTokens({ tokens, tokenIds: ['w1'], expectedRevision: 2 });
  assert.equal(restored.ok, true);
  assert.deepEqual(domain.buildProjection(tokens).deletedTokenIds, []);
});

test('batch deletion is atomic when one token is unknown', () => {
  const tokens = [token('w1', 't1', 1, 1.5)];
  const domain = service(tokens);
  const result = domain.deleteTokens({ tokens, tokenIds: ['w1', 'missing'], expectedRevision: 1 });
  assert.equal(result.ok, false);
  assert.equal(domain.getDecisions().length, 0);
  assert.equal(domain.getRevision(), 1);
  if (result.ok !== false) throw new Error('expected failure');
  assert.equal(result.error.code, 'UNKNOWN_TOKEN');
});

test('duplicate deletion and repeated restoration fail explicitly', () => {
  const tokens = [token('w1', 't1', 1, 1.5)];
  const domain = service(tokens);
  assert.equal(domain.deleteTokens({ tokens, tokenIds: ['w1'] }).ok, true);
  const duplicate = domain.deleteTokens({ tokens, tokenIds: ['w1'], expectedRevision: 2 });
  assert.equal(duplicate.ok, false);
  assert.equal(domain.restoreTokens({ tokens, tokenIds: ['w1'], expectedRevision: 2 }).ok, true);
  const repeated = domain.restoreTokens({ tokens, tokenIds: ['w1'], expectedRevision: 3 });
  assert.equal(repeated.ok, false);
  if (repeated.ok !== false) throw new Error('expected failure');
  assert.equal(repeated.error.code, 'INVALID_TRANSITION');
});

test('cross-project and cross-source projection decisions are rejected', () => {
  const tokens = [token('w1', 't1', 1, 1.5)];
  const domain = service(tokens);
  const deleted = domain.deleteTokens({ tokens, tokenIds: ['w1'] });
  assert.equal(deleted.ok, true);
  if (deleted.ok !== true) throw new Error('expected success');
  const bad = domain.getDecisions().map((decision) => ({
    ...decision,
    projectId: 'project-2',
  }));
  assert.throws(
    () =>
      buildWordDeletionProjection({
        tokens,
        decisions: bad,
        projectId: 'project-1',
        sourceAssetId: 'asset-1',
        sourceAudioHash: 'sha256:source',
        transcriptRevision: 'tr-1',
        timelineRevision: 2,
      }),
    /CROSS_PROJECT/,
  );
});

test('quality GOOD requires evidence and remains independent from deletion state', () => {
  const tokens = [token('w1', 't1', 1, 1.5)];
  const domain = service(tokens);
  const deleted = domain.deleteTokens({ tokens, tokenIds: ['w1'] });
  assert.equal(deleted.ok, true);
  if (deleted.ok !== true) throw new Error('expected success');
  const decision = domain.getDecisions()[0];

  const rejected = domain.assessQuality({
    tokens,
    decisionId: decision.decisionId,
    grade: 'GOOD',
    evidenceReferences: [],
    boundarySourceStartFlicks: null,
    boundarySourceEndFlicks: null,
    processingMethod: 'test',
    warnings: [],
  });
  assert.equal(rejected.ok, false);
  assert.equal(domain.getDecisions()[0].state, 'ACTIVE');

  const assessed = domain.assessQuality({
    tokens,
    decisionId: decision.decisionId,
    grade: 'BEST_EFFORT',
    evidenceReferences: ['acoustic-window:1'],
    boundarySourceStartFlicks: decision.sourceRange.startFlicks,
    boundarySourceEndFlicks: decision.sourceRange.endFlicks,
    processingMethod: 'acoustic-window',
    warnings: ['perceptual-listening-not-complete'],
  });
  assert.equal(assessed.ok, true);
  assert.equal(domain.getDecisions()[0].state, 'ACTIVE');
  assert.equal(domain.getDecisions()[0].quality.grade, 'BEST_EFFORT');
});

test('snapshots are deeply immutable, deterministic, and integrity protected', () => {
  const tokens = [token('w1', 't1', 1, 1.5)];
  const domain = service(tokens);
  assert.equal(domain.deleteTokens({ tokens, tokenIds: ['w1'] }).ok, true);
  const snapshot = domain.createSnapshot(tokens);
  assert.equal(validateWordDeletionSnapshot(snapshot), true);
  assert.equal(Object.isFrozen(snapshot), true);
  assert.equal(Object.isFrozen(snapshot.effectiveProjection), true);

  assert.throws(
    () => validateWordDeletionSnapshot({ ...snapshot, integrityDigest: '0'.repeat(64) }),
    (error) =>
      error instanceof WordDeletionDomainError &&
      error.code === 'SNAPSHOT_DIGEST',
  );
  assert.throws(
    () => validateWordDeletionSnapshot(snapshot, { timelineRevision: snapshot.timelineRevision + 1 }),
    (error) =>
      error instanceof WordDeletionDomainError &&
      error.code === 'SNAPSHOT_STALE',
  );

  const again = domain.createSnapshot(tokens);
  assert.equal(snapshot.integrityDigest, again.integrityDigest);
});

test('multiple tracks and adjacent deletions preserve source ranges', () => {
  const tokens = [
    token('w1', 't1', 1, 1.5),
    token('w2', 't1', 1.5, 2),
    token('w3', 't2', 1, 1.25),
  ];
  const domain = service(tokens);
  assert.equal(domain.deleteTokens({ tokens, tokenIds: ['w1', 'w2'] }).ok, true);
  const projection = domain.buildProjection(tokens);
  assert.deepEqual(projection.deletedTokenIds, ['w1', 'w2']);
  assert.equal(projection.segments.some((segment) => segment.trackId === 't2'), true);
  assert.equal(projection.segments.find((segment) => segment.deletedDecisionId)?.retained, false);
});

test('undo and redo restore deletion decisions without projection drift', () => {
  const tokens = [token('w1', 't1', 1, 1.5), token('w2', 't1', 1.5, 2)];
  const domain = service(tokens);
  assert.equal(domain.deleteTokens({ tokens, tokenIds: ['w1'] }).ok, true);
  assert.deepEqual(domain.buildProjection(tokens).deletedTokenIds, ['w1']);

  const undone = domain.undo(tokens);
  assert.equal(undone.ok, true);
  assert.deepEqual(domain.buildProjection(tokens).deletedTokenIds, []);

  const redone = domain.redo(tokens);
  assert.equal(redone.ok, true);
  assert.deepEqual(domain.buildProjection(tokens).deletedTokenIds, ['w1']);
});

test('soft-delete decision stores stable sourceRange and keeps all tokens addressable', () => {
  const tokens = [token('w1', 't1', 1, 1.5), token('w2', 't1', 1.5, 2)];
  const domain = service(tokens);
  const w1Start = tokens[0].range.startFlicks;
  const w1End = tokens[0].range.endFlicks;

  assert.equal(domain.deleteTokens({ tokens, tokenIds: ['w1'] }).ok, true);
  const decision = domain.getDecisions().find((d) => d.originalTokenId === 'w1');
  assert.ok(decision);
  assert.equal(decision!.state, 'ACTIVE');
  assert.equal(decision!.sourceRange.startFlicks, w1Start);
  assert.equal(decision!.sourceRange.endFlicks, w1End);
  // Tokens remain in the array with unchanged identity/range (App soft-delete contract).
  assert.equal(tokens.length, 2);
  assert.equal(tokens[0].id, 'w1');
  assert.equal(tokens[0].range.startFlicks, w1Start);
  assert.deepEqual(domain.buildProjection(tokens).deletedTokenIds, ['w1']);
});

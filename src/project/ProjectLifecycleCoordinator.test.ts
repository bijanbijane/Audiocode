import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ProjectLifecycleCoordinator,
  PROJECT_OWNERSHIP,
  digestJson,
} from './ProjectLifecycleCoordinator';
import type { EditTransaction } from '../contracts/v1_2';

function tx(id: string): EditTransaction {
  return {
    operationId: id,
    projectVersion: 1,
    timestamp: Date.now(),
    commitStatus: 'committed',
    description: id,
    coalescingKey: '',
    type: 'sync-locked-ripple-cut',
    beforeTracks: [],
    afterTracks: [],
  };
}

test('AC-05-001: coordinator owns final history install (no empty wipe after restore)', () => {
  const c = new ProjectLifecycleCoordinator();
  const mgr = c.installFinalHistoryForOpen({ undo: [tx('e1')], redo: [] });
  assert.equal(c.getHistoryManager(), mgr);
  assert.ok(mgr.canUndo());
  // Second install replaces atomically with another restored manager — never empty wipe of prior restore.
  const mgr2 = c.installFinalHistoryForOpen({ undo: [tx('e1'), tx('e2')], redo: [] });
  assert.equal(c.getHistoryManager(), mgr2);
  assert.ok(mgr2.canUndo());
});

test('AC-05-001: App feature cannot depend on private App setters — coordinator API is public', () => {
  const c = new ProjectLifecycleCoordinator();
  const seq = c.nextOpenSequence();
  c.commitProjectSwitch({
    projectId: 'p1',
    editRevision: 2,
    tracksDigest: 't',
    tokensDigest: 'k',
    recommendationsDigest: 'r',
    history: { undo: [tx('a')], redo: [] },
  });
  assert.equal(c.getActiveProjectId(), 'p1');
  assert.equal(c.getEditRevision(), 2);
  assert.ok(c.isOpenCurrent(seq));
  assert.equal(PROJECT_OWNERSHIP.projectSession, 'ProjectLifecycleCoordinator');
});

test('AC-05-003 via coordinator: reopen restores same history; A→B→A no leak', () => {
  const c = new ProjectLifecycleCoordinator();
  c.commitProjectSwitch({
    projectId: 'A',
    editRevision: 1,
    tracksDigest: 'ta',
    tokensDigest: 'ka',
    recommendationsDigest: 'ra',
    history: { undo: [tx('a1')], redo: [] },
  });
  assert.ok(c.getHistoryManager().canUndo());

  c.commitProjectSwitch({
    projectId: 'B',
    editRevision: 1,
    tracksDigest: 'tb',
    tokensDigest: 'kb',
    recommendationsDigest: 'rb',
    history: { undo: [tx('b1')], redo: [] },
  });
  assert.equal(c.getHistoryManager().getUndoStack()[0]?.operationId, 'b1');

  c.commitProjectSwitch({
    projectId: 'A',
    editRevision: 1,
    tracksDigest: 'ta',
    tokensDigest: 'ka',
    recommendationsDigest: 'ra',
    history: { undo: [tx('a1')], redo: [] },
  });
  assert.equal(c.getHistoryManager().getUndoStack()[0]?.operationId, 'a1');
});

test('AC-05-004 via coordinator: reverse-resolve stale journal ignored', async () => {
  const c = new ProjectLifecycleCoordinator();
  const seqA = c.nextOpenSequence();
  c.commitProjectSwitch({
    projectId: 'A',
    editRevision: 0,
    tracksDigest: '',
    tokensDigest: '',
    recommendationsDigest: '',
  });

  let resolveA!: (v: readonly { projectId: string; previousRevision: number; newRevision: number }[]) => void;
  const journalA = new Promise<
    readonly { projectId: string; previousRevision: number; newRevision: number }[]
  >((r) => {
    resolveA = r;
  });

  const applied: number[] = [];
  c.scheduleGuardedJournalLoad({
    identity: { projectId: 'A', requestSequence: seqA },
    baseEditRevision: 0,
    loadJournal: () => journalA,
    getCurrentSequence: () => c.getOpenSequence(),
    getActiveProjectId: () => c.getActiveProjectId(),
    onApplied: (rev) => applied.push(rev),
  });

  const seqB = c.nextOpenSequence();
  c.commitProjectSwitch({
    projectId: 'B',
    editRevision: 0,
    tracksDigest: 'tb',
    tokensDigest: 'kb',
    recommendationsDigest: 'rb',
  });
  c.scheduleGuardedJournalLoad({
    identity: { projectId: 'B', requestSequence: seqB },
    baseEditRevision: 0,
    loadJournal: async () => [
      { projectId: 'B', previousRevision: 0, newRevision: 1 },
      { projectId: 'B', previousRevision: 1, newRevision: 2 },
    ],
    getCurrentSequence: () => c.getOpenSequence(),
    getActiveProjectId: () => c.getActiveProjectId(),
    onApplied: (rev) => applied.push(rev),
  });

  await Promise.resolve();
  resolveA([
    { projectId: 'A', previousRevision: 0, newRevision: 1 },
    { projectId: 'A', previousRevision: 1, newRevision: 2 },
    { projectId: 'A', previousRevision: 2, newRevision: 3 },
  ]);
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(c.getActiveProjectId(), 'B');
  assert.equal(c.getEditRevision(), 2);
  assert.deepEqual(applied, [2]);
});

test('AC-05-002: ownership digests stay consistent; artificial divergence detected', () => {
  const c = new ProjectLifecycleCoordinator();
  const tracks = [{ id: 't1' }];
  const tokens = [{ id: 'k1' }];
  const recs = [{ id: 'r1' }];
  c.commitProjectSwitch({
    projectId: 'p',
    editRevision: 3,
    tracksDigest: digestJson(tracks),
    tokensDigest: digestJson(tokens),
    recommendationsDigest: digestJson(recs),
  });

  const ok = c.detectOwnershipDivergence({
    projectId: 'p',
    editRevision: 3,
    tracksDigest: digestJson(tracks),
    tokensDigest: digestJson(tokens),
    recommendationsDigest: digestJson(recs),
  });
  assert.deepEqual(ok, []);

  const bad = c.detectOwnershipDivergence({
    projectId: 'p',
    editRevision: 3,
    tracksDigest: digestJson([{ id: 'DIVERT' }]),
    tokensDigest: digestJson(tokens),
    recommendationsDigest: digestJson(recs),
  });
  assert.deepEqual(bad, ['tracks']);
});

test('AC-05-002: after edit update, snapshot matches view digests', () => {
  const c = new ProjectLifecycleCoordinator();
  c.commitProjectSwitch({
    projectId: 'p',
    editRevision: 1,
    tracksDigest: 't0',
    tokensDigest: 'k0',
    recommendationsDigest: 'r0',
  });
  c.updateCanonicalAfterEdit({
    editRevision: 2,
    tracksDigest: 't1',
    tokensDigest: 'k1',
    recommendationsDigest: 'r1',
  });
  assert.deepEqual(c.getSnapshot(), {
    projectId: 'p',
    editRevision: 2,
    tracksDigest: 't1',
    tokensDigest: 'k1',
    recommendationsDigest: 'r1',
  });
});

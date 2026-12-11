import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createFinalHistoryManagerForProject,
  shouldRestoreHistoryForOpen,
} from './historyRestoreOrchestration';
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

test('AC-05-003 red→green: restore lands on final manager; empty replace would lose undo', () => {
  const persisted = { undo: [tx('edit-1')], redo: [] as EditTransaction[] };
  const finalMgr = createFinalHistoryManagerForProject(persisted);
  assert.equal(finalMgr.canUndo(), true);
  assert.equal(finalMgr.getUndoStack()[0]?.operationId, 'edit-1');

  // Buggy pattern: replace after restore
  const wiped = createFinalHistoryManagerForProject(null);
  assert.equal(wiped.canUndo(), false);

  // Production path keeps finalMgr as the session manager
  assert.equal(finalMgr.canUndo(), true);
  assert.equal(shouldRestoreHistoryForOpen(null), true);
  assert.equal(shouldRestoreHistoryForOpen('other'), true);
});

test('AC-05-003: switch A→B→A does not leak stacks across managers', () => {
  const a = createFinalHistoryManagerForProject({ undo: [tx('a1')], redo: [] });
  const b = createFinalHistoryManagerForProject({ undo: [tx('b1')], redo: [] });
  assert.equal(a.getUndoStack()[0]?.operationId, 'a1');
  assert.equal(b.getUndoStack()[0]?.operationId, 'b1');
  const a2 = createFinalHistoryManagerForProject({ undo: [tx('a1')], redo: [] });
  assert.equal(a2.getUndoStack()[0]?.operationId, 'a1');
  assert.notEqual(a2.getUndoStack()[0]?.operationId, 'b1');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { applyJournalIfCurrent } from './journalLoadGuard';

test('AC-05-004: reverse-resolve stale journal A cannot mutate B revisions', () => {
  const refs = { projectRevision: 0, activeEditRevision: 0 };

  // B completes first
  const b = applyJournalIfCurrent({
    requestSequence: 2,
    currentSequence: 2,
    expectedProjectId: 'B',
    activeProjectId: 'B',
    journalEntries: [
      { projectId: 'B', previousRevision: 0, newRevision: 1 },
      { projectId: 'B', previousRevision: 1, newRevision: 2 },
    ],
    baseEditRevision: 0,
  });
  assert.equal(b.applied, true);
  refs.projectRevision = b.revision!;
  refs.activeEditRevision = b.revision!;

  // Late A resolves
  const aLate = applyJournalIfCurrent({
    requestSequence: 1,
    currentSequence: 2,
    expectedProjectId: 'A',
    activeProjectId: 'B',
    journalEntries: [{ projectId: 'A', previousRevision: 0, newRevision: 9 }],
    baseEditRevision: 0,
  });
  assert.equal(aLate.applied, false);
  assert.equal(aLate.reason, 'STALE_SEQUENCE');
  assert.equal(refs.projectRevision, 2);
  assert.equal(refs.activeEditRevision, 2);
});

test('AC-05-004: stale project id is ignored even if sequence matches', () => {
  const r = applyJournalIfCurrent({
    requestSequence: 3,
    currentSequence: 3,
    expectedProjectId: 'A',
    activeProjectId: 'B',
    journalEntries: [{ projectId: 'A', previousRevision: 0, newRevision: 1 }],
    baseEditRevision: 0,
  });
  assert.equal(r.applied, false);
  assert.equal(r.reason, 'STALE_PROJECT');
});

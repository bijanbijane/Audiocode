import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROJECT_CASCADE_STORES,
  ProjectDeletionCoordinator,
} from './ProjectDeletionCoordinator';

test('AC-09-004: delete with shared blob keeps blob when refCount>1', async () => {
  const blobs = new Map<string, number>([['blob-shared', 2]]);
  const projects = new Map<string, { audioBlobId: string }>([
    ['p1', { audioBlobId: 'blob-shared' }],
    ['p2', { audioBlobId: 'blob-shared' }],
  ]);
  const purged = new Set<string>();
  const coord = new ProjectDeletionCoordinator({
    loadProject: async (id) => projects.get(id) ?? null,
    tombstoneProject: async () => {},
    deleteStoreRecordsForProject: async (_id, stores) => [...stores],
    planBlobDelete: async (blobId) => {
      const n = blobs.get(blobId) ?? 0;
      if (n <= 1) {
        blobs.delete(blobId);
        return { deletedBlob: true };
      }
      blobs.set(blobId, n - 1);
      return { deletedBlob: false };
    },
    purgeOpfsAssets: async (id) => {
      purged.add(id);
    },
    removeProjectRecord: async (id) => {
      projects.delete(id);
    },
  });

  const result = await coord.deleteProject('p1');
  assert.equal(result.phase, 'DELETED');
  assert.equal(result.blobDeleted, false);
  assert.equal(blobs.get('blob-shared'), 1);
  assert.ok(purged.has('p1'));
  assert.deepEqual([...result.deletedStores], [...PROJECT_CASCADE_STORES]);
});

test('AC-09-004: interrupted delete + retry resumes to DELETED', async () => {
  let opfsFails = true;
  const projects = new Map([['p-int', { audioBlobId: 'b1' }]]);
  const blobs = new Map([['b1', 1]]);
  const coord = new ProjectDeletionCoordinator({
    loadProject: async (id) => projects.get(id) ?? null,
    tombstoneProject: async () => {},
    deleteStoreRecordsForProject: async (_id, stores) => [...stores],
    planBlobDelete: async (blobId) => {
      blobs.delete(blobId);
      return { deletedBlob: true };
    },
    purgeOpfsAssets: async () => {
      if (opfsFails) throw new Error('OPFS unavailable');
    },
    removeProjectRecord: async (id) => {
      projects.delete(id);
    },
  });

  await assert.rejects(() => coord.deleteProject('p-int'), /OPFS/);
  assert.equal(coord.getState('p-int')?.phase, 'FAILED');
  assert.equal(coord.getState('p-int')?.errorCode, 'OPFS_UNAVAILABLE');

  opfsFails = false;
  const resumed = await coord.deleteProject('p-int');
  assert.equal(resumed.phase, 'DELETED');
  assert.equal(projects.has('p-int'), false);
  assert.equal(blobs.has('b1'), false);
});

test('AC-09-004: after success no recoverable project reference remains', async () => {
  const projects = new Map([['gone', { audioBlobId: 'solo' }]]);
  const storeRows = new Map<string, string[]>([
    ['editDecisionJournal', ['gone']],
    ['projectHistory', ['gone']],
  ]);
  const coord = new ProjectDeletionCoordinator({
    loadProject: async (id) => projects.get(id) ?? null,
    tombstoneProject: async () => {},
    deleteStoreRecordsForProject: async (id, stores) => {
      for (const s of stores) {
        storeRows.set(
          s,
          (storeRows.get(s) ?? []).filter((x) => x !== id),
        );
      }
      return [...stores];
    },
    planBlobDelete: async () => ({ deletedBlob: true }),
    purgeOpfsAssets: async () => {},
    removeProjectRecord: async (id) => {
      projects.delete(id);
    },
  });
  await coord.deleteProject('gone');
  assert.equal(projects.has('gone'), false);
  for (const rows of storeRows.values()) {
    assert.ok(!rows.includes('gone'));
  }
});

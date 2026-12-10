/**
 * AC-09-004: Project deletion cascade with state machine.
 * ACTIVE → DELETING/TOMBSTONE → PURGING → DELETED
 */

export type ProjectDeletionPhase =
  | 'ACTIVE'
  | 'DELETING'
  | 'TOMBSTONE'
  | 'PURGING'
  | 'DELETED'
  | 'FAILED';

export interface ProjectDeletionSnapshot {
  readonly projectId: string;
  readonly phase: ProjectDeletionPhase;
  readonly deletedStores: readonly string[];
  readonly blobDeleted: boolean;
  readonly opfsPurged: boolean;
  readonly errorCode?: string;
}

export interface ProjectDeletionDeps {
  readonly loadProject: (projectId: string) => Promise<{ audioBlobId?: string } | null>;
  readonly tombstoneProject: (projectId: string) => Promise<void>;
  readonly deleteStoreRecordsForProject: (
    projectId: string,
    stores: readonly string[],
  ) => Promise<string[]>;
  readonly planBlobDelete: (audioBlobId: string) => Promise<{ deletedBlob: boolean }>;
  readonly purgeOpfsAssets: (projectId: string) => Promise<void>;
  readonly removeProjectRecord: (projectId: string) => Promise<void>;
  readonly persistDeletionState?: (snap: ProjectDeletionSnapshot) => Promise<void>;
}

export const PROJECT_CASCADE_STORES = [
  'editDecisionJournal',
  'editDecisionCheckpoints',
  'commitOperations',
  'projectCheckpoints',
  'recoveryOutcomes',
  'projectHistory',
  'restoreCandidates',
] as const;

export class ProjectDeletionCoordinator {
  private readonly states = new Map<string, ProjectDeletionSnapshot>();

  constructor(private readonly deps: ProjectDeletionDeps) {}

  getState(projectId: string): ProjectDeletionSnapshot | undefined {
    return this.states.get(projectId);
  }

  async deleteProject(projectId: string): Promise<ProjectDeletionSnapshot> {
    const existing = this.states.get(projectId);
    if (existing?.phase === 'DELETED') {
      return existing;
    }
    return this.resume(projectId, existing);
  }

  async resume(
    projectId: string,
    prior?: ProjectDeletionSnapshot,
  ): Promise<ProjectDeletionSnapshot> {
    let snap: ProjectDeletionSnapshot =
      prior ??
      this.states.get(projectId) ?? {
        projectId,
        phase: 'ACTIVE',
        deletedStores: [],
        blobDeleted: false,
        opfsPurged: false,
      };

    const commit = async (next: ProjectDeletionSnapshot) => {
      snap = next;
      this.states.set(projectId, next);
      await this.deps.persistDeletionState?.(next);
    };

    try {
      if (snap.phase === 'ACTIVE' || snap.phase === 'FAILED') {
        const project = await this.deps.loadProject(projectId);
        if (!project && snap.phase === 'ACTIVE') {
          // Idempotent: already gone
          const done: ProjectDeletionSnapshot = {
            projectId,
            phase: 'DELETED',
            deletedStores: [...PROJECT_CASCADE_STORES],
            blobDeleted: false,
            opfsPurged: true,
          };
          await commit(done);
          return done;
        }
        await this.deps.tombstoneProject(projectId);
        await commit({ ...snap, phase: 'TOMBSTONE' });
      }

      if (snap.phase === 'TOMBSTONE' || snap.phase === 'DELETING') {
        await commit({ ...snap, phase: 'DELETING' });
        const deletedStores = await this.deps.deleteStoreRecordsForProject(
          projectId,
          PROJECT_CASCADE_STORES,
        );
        await commit({ ...snap, phase: 'PURGING', deletedStores });
      }

      if (snap.phase === 'PURGING') {
        const project = await this.deps.loadProject(projectId);
        let blobDeleted = snap.blobDeleted;
        if (project?.audioBlobId) {
          const plan = await this.deps.planBlobDelete(project.audioBlobId);
          blobDeleted = plan.deletedBlob;
        }
        try {
          await this.deps.purgeOpfsAssets(projectId);
        } catch (err) {
          const failed: ProjectDeletionSnapshot = {
            ...snap,
            phase: 'FAILED',
            blobDeleted,
            errorCode:
              err instanceof Error && /OPFS/i.test(err.message)
                ? 'OPFS_UNAVAILABLE'
                : 'OPFS_PURGE_FAILED',
          };
          await commit(failed);
          throw Object.assign(new Error(failed.errorCode!), {
            code: failed.errorCode,
            retryable: true,
          });
        }
        await this.deps.removeProjectRecord(projectId);
        const done: ProjectDeletionSnapshot = {
          projectId,
          phase: 'DELETED',
          deletedStores: snap.deletedStores.length
            ? snap.deletedStores
            : [...PROJECT_CASCADE_STORES],
          blobDeleted,
          opfsPurged: true,
        };
        await commit(done);
        return done;
      }

      if (snap.phase === 'DELETED') return snap;
      return snap;
    } catch (err) {
      if (
        err &&
        typeof err === 'object' &&
        'code' in err &&
        String((err as { code: string }).code).startsWith('OPFS')
      ) {
        throw err;
      }
      const failed: ProjectDeletionSnapshot = {
        ...snap,
        phase: 'FAILED',
        errorCode: err instanceof Error ? err.message : String(err),
      };
      await commit(failed);
      throw err;
    }
  }
}

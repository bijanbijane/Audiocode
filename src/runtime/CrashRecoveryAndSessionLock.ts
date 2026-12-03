import type { ProjectDocument } from '../contracts/project-schema.contract';
import type { AssetIdentityRecord } from '../project-core/ProjectLifecycleAndMigrationEngine';

export type ProjectLockState =
  | 'ACQUIRING'
  | 'LOCKED'
  | 'LOCKED_BY_ANOTHER_TAB'
  | 'LOCK_UNAVAILABLE'
  | 'LOCK_LOST'
  | 'RELEASED'
  | 'ERROR';

export interface ProjectLockAcquisitionResult {
  acquired: boolean;
  state: ProjectLockState;
  ownerSessionId: string;
}

export interface RecoveryWriteResult {
  persisted: boolean;
  timestampMs: number;
  revision: number;
  errorCode?: string;
  message?: string;
}

export interface CrashRecoveryInspectionResult {
  status:
    | 'CLEAN_OR_NONE'
    | 'RECOVERY_AVAILABLE'
    | 'RECOVERY_CORRUPTED'
    | 'RECOVERY_INCOMPATIBLE'
    | 'RECOVERY_STORAGE_UNAVAILABLE';
  errorCode?: string;
  checkpointRevision?: number;
  updatedAtMs?: number;
}

export interface SafeCrashRecoveryExecutionResult {
  restored: boolean;
  document: ProjectDocument;
  status: string;
}

export interface RecoveryJournalStore {
  isDurable?: boolean;
  backendName?: string;
  readCheckpoint?(projectId: string): Promise<any | null>;
  writeCheckpoint?(projectId: string, payload: any): Promise<void>;
  clearCheckpoint?(projectId: string): Promise<void>;
  read?(id: string): Promise<string | null>;
  write?(id: string, payload: string): Promise<void>;
}

export class InMemoryAtomicLeaseStore {
  private readonly leases = new Map<string, { ownerId: string; expiresAtMs: number }>();

  public tryAcquire(projectId: string, ownerId: string, nowMs: number, ttlMs: number): boolean {
    const existing = this.leases.get(projectId);
    if (!existing || existing.ownerId === ownerId || existing.expiresAtMs <= nowMs) {
      this.leases.set(projectId, { ownerId, expiresAtMs: nowMs + ttlMs });
      return true;
    }
    return false;
  }

  public verifyOwner(projectId: string, ownerId: string, nowMs: number): boolean {
    const existing = this.leases.get(projectId);
    return Boolean(existing && existing.ownerId === ownerId && existing.expiresAtMs > nowMs);
  }

  public release(projectId: string, ownerId: string): void {
    const existing = this.leases.get(projectId);
    if (existing && existing.ownerId === ownerId) {
      this.leases.delete(projectId);
    }
  }
}

export interface CrashRecoveryAndSessionLockOptions {
  instanceId?: string;
  lockTtlMs?: number;
  leaseTtlMs?: number;
  leaseRenewIntervalMs?: number;
  disableDefaultLockBackends?: boolean;
  leaseStore?: InMemoryAtomicLeaseStore;
  nowFn?: () => number;
}

class InMemoryRecoveryJournalStore implements RecoveryJournalStore {
  public readonly isDurable = false;
  public readonly backendName = 'IN_MEMORY_FALLBACK';
  private store = new Map<string, any>();
  public async readCheckpoint(projectId: string): Promise<any | null> {
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        const raw = window.localStorage.getItem(`avp_recovery_${projectId}`);
        if (raw) return JSON.parse(raw);
      } catch {
        // ignore
      }
    }
    return this.store.get(projectId) ?? null;
  }
  public async writeCheckpoint(projectId: string, payload: any): Promise<void> {
    this.store.set(projectId, payload);
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(`avp_recovery_${projectId}`, JSON.stringify(payload));
      } catch {
        // ignore quota
      }
    }
  }
  public async clearCheckpoint(projectId: string): Promise<void> {
    this.store.delete(projectId);
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(`avp_recovery_${projectId}`);
    }
  }
}

export class CrashRecoveryAndSessionLock {
  private readonly journalStore: RecoveryJournalStore;
  private readonly instanceId: string;
  private readonly leaseStore?: InMemoryAtomicLeaseStore;
  private readonly leaseTtlMs: number;
  private readonly nowFn: () => number;
  private lockState: ProjectLockState = 'ACQUIRING';
  private activeProjectId: string | null = null;
  private lockLostListeners = new Set<(ev: { nextState: ProjectLockState; reasonCode: string }) => void>();

  public constructor(
    journalStore?: RecoveryJournalStore,
    options?: CrashRecoveryAndSessionLockOptions,
  ) {
    this.journalStore = journalStore ?? new InMemoryRecoveryJournalStore();
    this.instanceId = options?.instanceId ?? `inst_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    this.leaseStore = options?.leaseStore;
    this.leaseTtlMs = options?.leaseTtlMs ?? options?.lockTtlMs ?? 30_000;
    this.nowFn = options?.nowFn ?? (() => Date.now());
  }

  private async readCheckpointPayload(projectId: string): Promise<any | null> {
    if (this.journalStore.readCheckpoint) {
      return this.journalStore.readCheckpoint(projectId);
    }
    if (this.journalStore.read) {
      const raw = await this.journalStore.read(projectId);
      if (!raw) return null;
      return typeof raw === 'string' ? JSON.parse(raw) : raw;
    }
    return null;
  }

  private async writeCheckpointPayload(projectId: string, payload: any): Promise<void> {
    if (this.journalStore.writeCheckpoint) {
      await this.journalStore.writeCheckpoint(projectId, payload);
      return;
    }
    if (this.journalStore.write) {
      await this.journalStore.write(projectId, JSON.stringify(payload));
    }
  }

  public getLockState(): ProjectLockState {
    return this.lockState;
  }

  public onLockLost(cb: (ev: { nextState: ProjectLockState; reasonCode: string }) => void): () => void {
    this.lockLostListeners.add(cb);
    return () => {
      this.lockLostListeners.delete(cb);
    };
  }

  public async acquireProjectLock(projectId: string): Promise<ProjectLockAcquisitionResult> {
    const now = this.nowFn();
    if (this.leaseStore) {
      const ok = this.leaseStore.tryAcquire(projectId, this.instanceId, now, this.leaseTtlMs);
      if (!ok) {
        this.lockState = 'LOCKED_BY_ANOTHER_TAB';
        return {
          acquired: false,
          state: 'LOCKED_BY_ANOTHER_TAB',
          ownerSessionId: this.instanceId,
        };
      }
    }
    this.activeProjectId = projectId;
    this.lockState = 'LOCKED';
    return {
      acquired: true,
      state: 'LOCKED',
      ownerSessionId: this.instanceId,
    };
  }

  public async releaseProjectLockAsync(): Promise<void> {
    if (this.leaseStore && this.activeProjectId) {
      this.leaseStore.release(this.activeProjectId, this.instanceId);
    }
    this.lockState = 'RELEASED';
    this.activeProjectId = null;
  }

  public async verifyActiveLockOwnership(projectId: string): Promise<boolean> {
    if (this.lockState !== 'LOCKED') return false;
    if (this.activeProjectId && this.activeProjectId !== projectId) return false;
    if (this.leaseStore) {
      return this.leaseStore.verifyOwner(projectId, this.instanceId, this.nowFn());
    }
    return true;
  }

  public async inspectCrashRecovery(projectId: string): Promise<CrashRecoveryInspectionResult> {
    try {
      const cp = await this.readCheckpointPayload(projectId);
      if (!cp || cp.shutdownState === 'CLEAN') {
        return { status: 'CLEAN_OR_NONE' };
      }
      return {
        status: 'RECOVERY_AVAILABLE',
        checkpointRevision: cp.document?.revision ?? 0,
        updatedAtMs: cp.updatedAtMs ?? this.nowFn(),
      };
    } catch {
      return { status: 'RECOVERY_STORAGE_UNAVAILABLE', errorCode: 'STORAGE_READ_FAILED' };
    }
  }

  public async executeSafeCrashRecovery(params: {
    currentSavedProject: ProjectDocument;
    conflictResolution?: 'REJECT_STALE' | 'FORCE_RESTORE_STALE';
  }): Promise<SafeCrashRecoveryExecutionResult> {
    const cp = await this.readCheckpointPayload(params.currentSavedProject.projectId);
    if (
      cp &&
      cp.shutdownState === 'DIRTY_ACTIVE' &&
      cp.document &&
      (cp.document.revision >= params.currentSavedProject.revision ||
        params.conflictResolution === 'FORCE_RESTORE_STALE')
    ) {
      return {
        restored: true,
        document: cp.document,
        status: 'RECOVERED_FROM_CHECKPOINT',
      };
    }
    return {
      restored: false,
      document: params.currentSavedProject,
      status: 'NO_RECOVERY_NEEDED',
    };
  }

  public async persistRecoveryCheckpoint(
    doc: ProjectDocument,
    opts?: {
      shutdownState?: 'DIRTY_ACTIVE' | 'CLEAN';
      requiredAssetIdentities?: AssetIdentityRecord[];
      requireHeldLock?: boolean;
    },
  ): Promise<RecoveryWriteResult> {
    const now = this.nowFn();
    if (opts?.requireHeldLock && this.lockState !== 'LOCKED') {
      return {
        persisted: false,
        timestampMs: now,
        revision: doc.revision,
        errorCode: 'LOCK_NOT_HELD',
        message: 'قفل انحصاری پروژه در اختیار این نشست نیست.',
      };
    }
    try {
      await this.writeCheckpointPayload(doc.projectId, {
        shutdownState: opts?.shutdownState ?? 'DIRTY_ACTIVE',
        document: doc,
        requiredAssetIdentities: opts?.requiredAssetIdentities ?? [],
        updatedAtMs: now,
      });
      return {
        persisted: true,
        timestampMs: now,
        revision: doc.revision,
      };
    } catch (err) {
      return {
        persisted: false,
        timestampMs: now,
        revision: doc.revision,
        errorCode: 'WRITE_FAILED',
        message: err instanceof Error ? err.message : 'نوشتن چک‌پوینت بازیابی ناموفق بود.',
      };
    }
  }

  public async completeCleanShutdown(
    doc: ProjectDocument,
    assetIdentities: AssetIdentityRecord[] = [],
  ): Promise<{ checkpointResult: RecoveryWriteResult }> {
    let checkpointResult: RecoveryWriteResult = {
      persisted: true,
      timestampMs: this.nowFn(),
      revision: doc.revision,
    };
    if (this.activeProjectId) {
      checkpointResult = await this.persistRecoveryCheckpoint(doc, {
        shutdownState: 'CLEAN',
        requiredAssetIdentities: assetIdentities,
      });
    }
    await this.releaseProjectLockAsync();
    return { checkpointResult };
  }
}

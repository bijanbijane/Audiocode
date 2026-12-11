/**
 * AVAPARDAZ — Local-First IndexedDB Project Library & Ref-Counted Audio Blob Store (Phase 02)
 *
 * Stores:
 * - `projects`: PersistedProjectRecord (metadata + tracks + tokens + recommendations + projectPreferences)
 * - `audioBlobs`: PersistedAudioBlobRecord (immutable audio File/Blob deduplicated by SHA-256 with refCount)
 *
 * Guarantees:
 * - Atomic project creation: rolls back blob refCount if project record write fails (zero orphans).
 * - Safe Duplicate: increments audioBlob.refCount and clones mutable tracks/tokens/recommendations.
 * - Safe Delete: decrements audioBlob.refCount and deletes the underlying audio blob ONLY when refCount reaches 0.
 * - Corrupt record protection: validates every read record with `isPersistedProjectRecordValid`.
 * - Graceful memory fallback when IndexedDB is unavailable in restricted contexts.
 */

import {
  PersistedAudioBlobMeta,
  PersistedProjectRecord,
  PersistedProjectSummary,
  ProjectPreferencesRecord,
  buildDuplicatedProjectRecord,
  deriveProjectStatus,
  isPersistedProjectRecordValid,
  planBlobRefCountOnDelete,
  validateProjectName,
} from './projectLibraryLogic';
import type { PersianWordToken, SmartRecommendation, Track } from '../contracts/v1_2';
import type {
  DurableEditJournalEntry,
  DurableEditCheckpoint,
} from '../project-core/DurableEditDecisionJournal';
import {
  buildDurableJournalIntegrityDigest,
  validateDurableJournalSequence,
  validateDurableJournalEntry,
} from '../project-core/DurableEditDecisionJournal';
import {
  buildProjectCheckpoint,
  reconstructProjectCheckpoint,
  selectLatestVerifiedCheckpoint,
  verifyProjectCheckpoint,
  type ProjectCheckpointRecord,
  type ProjectCheckpointCandidate,
  type ProjectCheckpointSelectionResult,
} from './ProjectCheckpointManager';
import {
  createRecoveryAttemptId,
  type ProjectRecoveryExecutionResult,
  type ProjectRecoveryInspection,
  type ProjectRecoveryOutcome,
} from './ProjectRecoveryCoordinator';
import type { DurableProjectHistoryRecord } from '../engine/DurableProjectHistory';
import type { RestoreCandidateRecord } from '../lifecycle/RestoreCoordinator';
import {
  preflightStorageWrite,
  type StoragePreflightResult,
} from '../runtime/StorageResilience';
import {
  detectStorageCapabilities,
  inspectStorageCapabilities,
  normalizeStorageError,
  selectStorageProvider,
  StorageCapabilities,
  StorageFoundationError,
  StorageProviderSelection,
} from '../runtime/StorageFoundation';
import {
  createDurableCommitOperation,
  isCompatibleDurableCommitOperation,
  transitionDurableCommit,
  type DurableCommitOperation,
  type DurableCommitLifecycleState,
} from './DurableCommitProtocol';

const DB_NAME = 'avapardaz_project_hub_v1';
const DB_VERSION = 3;
const STORE_PROJECTS = 'projects';
const STORE_AUDIO_BLOBS = 'audioBlobs';
const STORE_EDIT_JOURNAL = 'editDecisionJournal';
const STORE_EDIT_CHECKPOINTS = 'editDecisionCheckpoints';
const STORE_COMMIT_OPERATIONS = 'commitOperations';
const STORE_PROJECT_CHECKPOINTS = 'projectCheckpoints';
const STORE_RECOVERY_OUTCOMES = 'recoveryOutcomes';
const STORE_PROJECT_HISTORY = 'projectHistory';
const STORE_RESTORE_CANDIDATES = 'restoreCandidates';

interface PersistedAudioBlobRecord extends PersistedAudioBlobMeta {
  blob: Blob;
}

export type ProjectStoreErrorCode =
  | 'STORAGE_QUOTA_EXCEEDED'
  | 'STORAGE_UNAVAILABLE'
  | 'PROJECT_NOT_FOUND'
  | 'PROJECT_CORRUPTED'
  | 'AUDIO_BLOB_MISSING'
  | 'SOURCE_DIGEST_MISMATCH'
  | 'SOURCE_HASH_FAILED'
  | 'STALE_REVISION'
  | 'PROJECT_ALREADY_EXISTS'
  | 'VALIDATION_ERROR'
  | 'UNKNOWN_ERROR';

export class ProjectStoreError extends Error {
  public readonly code: ProjectStoreErrorCode;
  public readonly messageFa: string;

  constructor(code: ProjectStoreErrorCode, messageEn: string, messageFa: string) {
    super(messageEn);
    this.name = 'ProjectStoreError';
    this.code = code;
    this.messageFa = messageFa;
  }
}

export interface StorageUsageEstimate {
  readonly supported: boolean;
  readonly usageBytes: number | null;
  readonly quotaBytes: number | null;
  readonly projectCount: number;
  readonly audioBlobCount: number;
  readonly totalAudioBytes: number;
}

export type DurableEditCommitResult =
  | { readonly ok: true; readonly duplicate: boolean }
  | {
      readonly ok: false;
      readonly code:
        | 'STALE_REVISION'
        | 'DUPLICATE_TRANSACTION'
        | 'CROSS_PROJECT'
        | 'CROSS_SOURCE'
        | 'STORAGE_FAILED';
      readonly message: string;
    };

export const MAX_IMPORTED_SOURCE_BYTES = 512 * 1024 * 1024;

const SUPPORTED_IMPORT_CONTAINERS = new Set([
  'wav',
  'mp3',
  'ogg',
  'webm',
  'synthetic-pcm',
]);

function classifyStorageError(err: unknown): ProjectStoreError {
  if (err instanceof ProjectStoreError) return err;
  const normalized = normalizeStorageError(err);
  if (
    normalized.code === 'STORAGE_UNAVAILABLE' ||
    normalized.code === 'INITIALIZATION_FAILED' ||
    normalized.code === 'IO_FAILURE'
  ) {
    return new ProjectStoreError(
      'STORAGE_UNAVAILABLE',
      'Local project storage is unavailable.',
      'حافظهٔ محلی پروژه در دسترس نیست.',
    );
  }
  if (normalized.code === 'QUOTA_EXCEEDED') {
    return new ProjectStoreError(
      'STORAGE_QUOTA_EXCEEDED',
      'Browser local storage quota exceeded.',
      'فضای ذخیره‌سازی محلی مرورگر پر شده است. لطفاً چند پروژه قدیمی را حذف کنید و دوباره تلاش کنید.',
    );
  }
  if (normalized.code === 'PERMISSION_DENIED') {
    return new ProjectStoreError(
      'STORAGE_UNAVAILABLE',
      'Permission denied accessing local project storage.',
      'دسترسی به حافظهٔ محلی پروژه مجاز نیست.',
    );
  }
  if (normalized.code === 'TRANSACTION_ABORTED') {
    return new ProjectStoreError(
      'STORAGE_UNAVAILABLE',
      'The project storage transaction was aborted.',
      'تراکنش ذخیره‌سازی پروژه لغو شد.',
    );
  }
  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err);
  if (name === 'QuotaExceededError' || /quota/i.test(msg)) {
    return new ProjectStoreError(
      'STORAGE_QUOTA_EXCEEDED',
      'Browser local storage quota exceeded.',
      'فضای ذخیره‌سازی محلی مرورگر پر شده است. لطفاً چند پروژه قدیمی را حذف کنید و دوباره تلاش کنید.',
    );
  }
  return new ProjectStoreError(
    'UNKNOWN_ERROR',
    msg || 'Unexpected project storage failure.',
    'خطای غیرمنتظره در ذخیره‌سازی محلی پروژه رخ داد. لطفاً دوباره تلاش کنید.',
  );
}

async function computeBlobSha256Hex(blob: Blob): Promise<string> {
  try {
    if (typeof crypto === 'undefined' || !crypto.subtle) {
      throw new ProjectStoreError(
        'SOURCE_HASH_FAILED',
        'SHA-256 source hashing is unavailable in this runtime.',
        'محاسبهٔ امضای امن فایل صوتی در این محیط در دسترس نیست.',
      );
    }
    const buf = await blob.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch (err) {
    if (err instanceof ProjectStoreError) throw err;
    throw new ProjectStoreError(
      'SOURCE_HASH_FAILED',
      'Failed to calculate the source audio SHA-256 digest.',
      'محاسبهٔ امضای SHA-256 فایل صوتی ناموفق بود.',
    );
  }
}

export async function verifySourceAssetIntegrity(params: {
  readonly blob: Blob;
  readonly sourceFileSizeBytes: number;
  readonly sourceSha256?: string;
  readonly sourceIntegrityState?: 'VERIFIED' | 'UNVERIFIED_LEGACY';
  readonly blobSha256?: string;
}): Promise<string | null> {
  if (!(params.blob instanceof Blob)) {
    throw new ProjectStoreError(
      'AUDIO_BLOB_MISSING',
      'The source asset is missing or is not a Blob.',
      'فایل صوتی اصلی موجود نیست.',
    );
  }
  if (params.blob.size !== params.sourceFileSizeBytes) {
    throw new ProjectStoreError(
      'SOURCE_DIGEST_MISMATCH',
      'Source asset size does not match project metadata.',
      'اندازهٔ فایل صوتی با اطلاعات پروژه سازگار نیست.',
    );
  }
  if (!params.sourceSha256) return null;
  const verifiedSha256 = await computeBlobSha256Hex(params.blob);
  if (
    params.sourceIntegrityState !== 'VERIFIED' ||
    (params.blobSha256 !== undefined && params.blobSha256 !== params.sourceSha256) ||
    verifiedSha256 !== params.sourceSha256
  ) {
    throw new ProjectStoreError(
      'SOURCE_DIGEST_MISMATCH',
      'Source asset failed SHA-256 integrity verification.',
      'یکپارچگی فایل صوتی اصلی تأیید نشد.',
    );
  }
  return verifiedSha256;
}

function createProjectId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `proj_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `proj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function toSummary(record: PersistedProjectRecord): PersistedProjectSummary {
  return {
    id: record.id,
    schemaVersion: record.schemaVersion,
    name: record.name,
    sourceFileName: record.sourceFileName,
    sourceFileType: record.sourceFileType,
    sourceFileSizeBytes: record.sourceFileSizeBytes,
    audioBlobId: record.audioBlobId,
    durationSec: record.durationSec,
    sampleRate: record.sampleRate,
    trackCount: record.trackCount,
    wordCount: record.wordCount,
    pendingSuggestionCount: record.pendingSuggestionCount,
    status: record.status,
    storageState: record.storageState,
    createdAtMs: record.createdAtMs,
    updatedAtMs: record.updatedAtMs,
    lastOpenedAtMs: record.lastOpenedAtMs,
    waveformPreviewPeaks: record.waveformPreviewPeaks,
    ownerAccountId: record.ownerAccountId ?? null,
  };
}

class ProjectLibraryRepository {
  private dbPromise: Promise<IDBDatabase> | null = null;
  private memProjects = new Map<string, PersistedProjectRecord>();
  private memBlobs = new Map<string, PersistedAudioBlobRecord>();
  private commitQueues = new Map<string, Promise<DurableEditCommitResult>>();
  private recoveryQueues = new Map<string, Promise<ProjectRecoveryExecutionResult>>();

  public getStorageCapabilities(): StorageCapabilities {
    return detectStorageCapabilities();
  }

  public getProjectMetadataProviderSelection(): StorageProviderSelection {
    return selectStorageProvider('PROJECT_METADATA', this.getStorageCapabilities());
  }

  public getSourceAudioProviderSelection(): StorageProviderSelection {
    return selectStorageProvider('SOURCE_AUDIO', this.getStorageCapabilities());
  }

  public async preflightProjectWrite(
    requiredBytes: number,
  ): Promise<StoragePreflightResult> {
    const capabilities = await inspectStorageCapabilities();
    const provider = selectStorageProvider('PROJECT_METADATA', capabilities);
    return preflightStorageWrite({
      requiredBytes,
      estimate: capabilities.storageEstimate,
      providerAvailable:
        provider.status === 'SELECTED' || provider.status === 'DEGRADED',
    });
  }

  private openDb(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    if (typeof indexedDB === 'undefined') {
      const unavailable = new StorageFoundationError(
        'STORAGE_UNAVAILABLE',
        'IndexedDB is unavailable; authoritative project storage cannot be initialized.',
      );
      this.dbPromise = Promise.reject(unavailable);
      return this.dbPromise;
    }
    this.dbPromise = new Promise((resolve, reject) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
            db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains(STORE_AUDIO_BLOBS)) {
            db.createObjectStore(STORE_AUDIO_BLOBS, { keyPath: 'blobId' });
          }
          if (!db.objectStoreNames.contains(STORE_EDIT_JOURNAL)) {
            db.createObjectStore(STORE_EDIT_JOURNAL, { keyPath: 'transactionId' });
          }
          if (!db.objectStoreNames.contains(STORE_EDIT_CHECKPOINTS)) {
            db.createObjectStore(STORE_EDIT_CHECKPOINTS, { keyPath: 'projectId' });
          }
          if (!db.objectStoreNames.contains(STORE_COMMIT_OPERATIONS)) {
            db.createObjectStore(STORE_COMMIT_OPERATIONS, { keyPath: 'operationId' });
          }
          if (!db.objectStoreNames.contains(STORE_PROJECT_CHECKPOINTS)) {
            db.createObjectStore(STORE_PROJECT_CHECKPOINTS, { keyPath: 'checkpointId' });
          }
          if (!db.objectStoreNames.contains(STORE_RECOVERY_OUTCOMES)) {
            db.createObjectStore(STORE_RECOVERY_OUTCOMES, { keyPath: 'attemptId' });
          }
          if (!db.objectStoreNames.contains(STORE_PROJECT_HISTORY)) {
            db.createObjectStore(STORE_PROJECT_HISTORY, { keyPath: 'projectId' });
          }
          if (!db.objectStoreNames.contains(STORE_RESTORE_CANDIDATES)) {
            db.createObjectStore(STORE_RESTORE_CANDIDATES, { keyPath: 'candidateId' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () =>
          reject(
            this.normalizeIndexedDbInitializationError(
              req.error ?? new Error('IndexedDB initialization failed'),
            ),
          );
        req.onblocked = () =>
          reject(
            new StorageFoundationError(
              'INITIALIZATION_FAILED',
              'IndexedDB project storage initialization is blocked by another connection.',
            ),
          );
      } catch {
        reject(
          this.normalizeIndexedDbInitializationError(
            new Error('IndexedDB initialization threw synchronously'),
          ),
        );
      }
    });
    return this.dbPromise;
  }

  private normalizeIndexedDbInitializationError(error: unknown): StorageFoundationError {
    const normalized = normalizeStorageError(error);
    return normalized.code === 'UNKNOWN'
      ? new StorageFoundationError(
          'INITIALIZATION_FAILED',
          'IndexedDB project storage could not be initialized.',
          error,
        )
      : normalized;
  }

  private idbReq<T>(request: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('IDB request failed'));
    });
  }

  private readonly memJournal = new Map<string, DurableEditJournalEntry>();
  private readonly memCheckpoints = new Map<string, DurableEditCheckpoint>();

  private async putCommitOperation(operation: DurableCommitOperation): Promise<void> {
    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_COMMIT_OPERATIONS, 'readwrite');
      tx.objectStore(STORE_COMMIT_OPERATIONS).put(structuredClone(operation));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Commit operation write failed.'));
      tx.onabort = () => reject(tx.error ?? new Error('Commit operation transaction aborted.'));
    });
  }

  private async executeDurableCommit(params: {
    readonly projectId: string;
    readonly sourceAssetId: string;
    readonly sourceAudioHash: string;
    readonly entry: DurableEditJournalEntry;
    readonly updatedProjectPatch: {
      tracks: Track[];
      tokens: PersianWordToken[];
      recommendations: SmartRecommendation[];
      wordDeletionDecisions?: PersistedProjectRecord['wordDeletionDecisions'];
      projectPreferences?: ProjectPreferencesRecord;
    };
  }): Promise<DurableEditCommitResult> {
    try {
      const db = await this.openDb();
      const operationStore = db.transaction(STORE_COMMIT_OPERATIONS, 'readonly')
        .objectStore(STORE_COMMIT_OPERATIONS);
      const existingRaw = await this.idbReq(operationStore.get(params.entry.transactionId)) as
        | DurableCommitOperation
        | undefined;

      let operation = createDurableCommitOperation({
        operationId: params.entry.transactionId,
        projectId: params.projectId,
        sourceAssetId: params.sourceAssetId,
        sourceAudioHash: params.sourceAudioHash,
        payloadDigest: params.entry.payloadDigest,
        previousRevision: params.entry.previousRevision,
        newRevision: params.entry.newRevision,
        nowMs: params.entry.createdAtMs,
      });

      if (existingRaw) {
        if (!isCompatibleDurableCommitOperation(existingRaw, operation)) {
          return {
            ok: false,
            code: 'DUPLICATE_TRANSACTION',
            message: 'Operation identifier was reused with conflicting commit data.',
          };
        }
        if (existingRaw.state === 'COMMITTED') {
          const verified = await this.verifyDurableCommit(db, params, existingRaw);
          return verified
            ? { ok: true, duplicate: true }
            : {
                ok: false,
                code: 'STORAGE_FAILED',
                message: 'Completed commit could not be verified.',
              };
        }
        operation = existingRaw;
      }

      if (operation.state === 'CREATED') {
        operation = transitionDurableCommit(operation, 'VALIDATED');
        operation = transitionDurableCommit(operation, 'PREPARING');
        operation = transitionDurableCommit(operation, 'WRITING');
        await this.putCommitOperation(operation);
      } else if (operation.state === 'RECOVERY_REQUIRED' || operation.state === 'WRITING') {
        operation = operation.state === 'RECOVERY_REQUIRED'
          ? transitionDurableCommit(operation, 'PREPARING')
          : operation;
        operation = operation.state === 'PREPARING'
          ? transitionDurableCommit(operation, 'WRITING')
          : operation;
        await this.putCommitOperation(operation);
      } else if (operation.state === 'FAILED' || operation.state === 'ABORTED') {
        return {
          ok: false,
          code: 'STORAGE_FAILED',
          message: 'The commit is terminally failed or aborted; recovery is required.',
        };
      }

      return await new Promise<DurableEditCommitResult>((resolve, reject) => {
        const tx = db.transaction(
          [STORE_PROJECTS, STORE_EDIT_JOURNAL, STORE_COMMIT_OPERATIONS],
          'readwrite',
        );
        const projectStore = tx.objectStore(STORE_PROJECTS);
        const journalStore = tx.objectStore(STORE_EDIT_JOURNAL);
        const commitStore = tx.objectStore(STORE_COMMIT_OPERATIONS);
        let duplicate = false;

        const projectReq = projectStore.get(params.projectId);
        projectReq.onsuccess = () => {
          const existing = projectReq.result as PersistedProjectRecord | undefined;
          if (!isPersistedProjectRecordValid(existing)) {
            resolve({ ok: false, code: 'STORAGE_FAILED', message: 'Project record unavailable.' });
            return;
          }
          const existingRevision = existing.editRevision ?? 0;
          if (params.entry.previousRevision !== existingRevision) {
            const recovery = transitionDurableCommit(operation, 'RECOVERY_REQUIRED', Date.now(), {
              code: 'STALE_VERSION',
              message: 'Project revision changed before commit finalization.',
            });
            commitStore.put(structuredClone(recovery));
            resolve({ ok: false, code: 'STALE_REVISION', message: 'Project revision conflict.' });
            return;
          }

          const journalReq = journalStore.get(params.entry.transactionId);
          journalReq.onsuccess = () => {
            if (journalReq.result) {
              duplicate = true;
              const verifying = transitionDurableCommit(operation, 'VERIFYING');
              const committed = transitionDurableCommit(verifying, 'COMMITTED');
              commitStore.put(structuredClone(committed));
              return;
            }
          const journalEntry: DurableEditJournalEntry = Object.freeze({
            ...params.entry,
            commitId: params.entry.transactionId,
            projectSequence: params.entry.newRevision,
            operationState: 'COMMITTED',
            parentOperationId:
              params.entry.previousRevision > 0
                ? existing.latestEditTransactionId ?? null
                : null,
            completedAtMs: params.entry.createdAtMs,
          });
          const enrichedJournalEntry: DurableEditJournalEntry = Object.freeze({
            ...journalEntry,
            integrityDigest: buildDurableJournalIntegrityDigest(journalEntry),
          });
            const updated: PersistedProjectRecord = {
              ...existing,
              tracks: structuredClone(params.updatedProjectPatch.tracks),
              tokens: structuredClone(params.updatedProjectPatch.tokens),
              recommendations: structuredClone(params.updatedProjectPatch.recommendations),
              trackCount: params.updatedProjectPatch.tracks.length,
              wordCount: params.updatedProjectPatch.tokens.length,
              wordDeletionDecisions: params.updatedProjectPatch.wordDeletionDecisions
                ? structuredClone(params.updatedProjectPatch.wordDeletionDecisions)
                : existing.wordDeletionDecisions,
              projectPreferences: params.updatedProjectPatch.projectPreferences
                ? structuredClone(params.updatedProjectPatch.projectPreferences)
                : existing.projectPreferences,
              editRevision: params.entry.newRevision,
              latestEditTransactionId: params.entry.transactionId,
              latestJournalSequence: params.entry.newRevision,
              updatedAtMs: params.entry.createdAtMs,
            };
            const verifying = transitionDurableCommit(operation, 'VERIFYING');
            const committed = transitionDurableCommit(verifying, 'COMMITTED');
            projectStore.put(updated);
            journalStore.put(structuredClone(enrichedJournalEntry));
            commitStore.put(structuredClone(committed));
          };
          journalReq.onerror = () => reject(journalReq.error);
        };
        projectReq.onerror = () => reject(projectReq.error);
        tx.oncomplete = () => {
          void this.verifyDurableCommit(db, params, operation)
            .then((verified) => {
              resolve(verified
                ? { ok: true, duplicate }
                : {
                    ok: false,
                    code: 'STORAGE_FAILED',
                    message: 'Durable commit verification failed.',
                  });
            })
            .catch((error) => reject(error));
        };
        tx.onerror = () => reject(tx.error ?? new Error('Commit transaction failed.'));
        tx.onabort = () => reject(tx.error ?? new Error('Commit transaction aborted.'));
      }).catch(async (error) => {
        try {
          const recovery = transitionDurableCommit(operation, 'RECOVERY_REQUIRED', Date.now(), {
            code: 'RECOVERY_REQUIRED',
            message: 'Commit transaction did not complete; recovery inspection is required.',
          });
          await this.putCommitOperation(recovery);
        } catch {
          // Preserve the original commit failure if recovery metadata cannot be written.
        }
        return {
          ok: false,
          code: 'STORAGE_FAILED' as const,
          message: error instanceof Error ? error.message : 'Durable commit failed.',
        };
      });
    } catch (err) {
      return {
        ok: false,
        code: 'STORAGE_FAILED',
        message: err instanceof Error ? err.message : 'Durable commit failed.',
      };
    }
  }

  private async verifyDurableCommit(
    db: IDBDatabase,
    params: {
      readonly projectId: string;
      readonly entry: DurableEditJournalEntry;
    },
    operation: DurableCommitOperation,
  ): Promise<boolean> {
    const tx = db.transaction(
      [STORE_PROJECTS, STORE_EDIT_JOURNAL, STORE_COMMIT_OPERATIONS],
      'readonly',
    );
    const project = await this.idbReq(
      tx.objectStore(STORE_PROJECTS).get(params.projectId),
    ) as PersistedProjectRecord | undefined;
    const journal = await this.idbReq(
      tx.objectStore(STORE_EDIT_JOURNAL).get(params.entry.transactionId),
    ) as DurableEditJournalEntry | undefined;
    const commitOperation = await this.idbReq(
      tx.objectStore(STORE_COMMIT_OPERATIONS).get(params.entry.transactionId),
    ) as DurableCommitOperation | undefined;
    return (
      isPersistedProjectRecordValid(project) &&
      project.editRevision === params.entry.newRevision &&
      project.latestEditTransactionId === params.entry.transactionId &&
      journal?.transactionId === params.entry.transactionId &&
      commitOperation?.operationId === params.entry.transactionId &&
      commitOperation.state === 'COMMITTED' &&
      isCompatibleDurableCommitOperation(commitOperation, {
        ...operation,
        state: 'COMMITTED',
      })
    );
  }

  public async getCommitOperation(operationId: string): Promise<DurableCommitOperation | null> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_COMMIT_OPERATIONS, 'readonly');
    const result = await this.idbReq(
      tx.objectStore(STORE_COMMIT_OPERATIONS).get(operationId),
    ) as DurableCommitOperation | undefined;
    return result ?? null;
  }

  public async commitDurableEdit(params: {
    readonly projectId: string;
    readonly sourceAssetId: string;
    readonly sourceAudioHash: string;
    readonly entry: DurableEditJournalEntry;
    readonly updatedProjectPatch: {
      tracks: Track[];
      tokens: PersianWordToken[];
      recommendations: SmartRecommendation[];
      wordDeletionDecisions?: PersistedProjectRecord['wordDeletionDecisions'];
      projectPreferences?: ProjectPreferencesRecord;
    };
  }): Promise<DurableEditCommitResult> {
    if (params.entry.projectId !== params.projectId) {
      return { ok: false, code: 'CROSS_PROJECT', message: 'Journal project mismatch.' };
    }
    if (
      params.entry.sourceAssetId !== params.sourceAssetId ||
      params.entry.sourceAudioHash !== params.sourceAudioHash
    ) {
      return { ok: false, code: 'CROSS_SOURCE', message: 'Journal source mismatch.' };
    }
    const previousTask: Promise<DurableEditCommitResult> =
      this.commitQueues.get(params.projectId) ??
      Promise.resolve({
        ok: false,
        code: 'STORAGE_FAILED',
        message: 'No previous commit task.',
      });
    let task: Promise<DurableEditCommitResult>;
    task = previousTask
      .catch(() => {})
      .then(() => this.executeDurableCommit(params));
    this.commitQueues.set(params.projectId, task);
    try {
      return await task;
    } finally {
      if (this.commitQueues.get(params.projectId) === task) {
        this.commitQueues.delete(params.projectId);
      }
    }
  }

  public async getDurableEditJournal(projectId: string): Promise<DurableEditJournalEntry[]> {
    if (typeof projectId !== 'string' || projectId.trim().length === 0) {
      throw new ProjectStoreError(
        'VALIDATION_ERROR',
        'Invalid project identifier.',
        'شناسهٔ پروژه نامعتبر است.',
      );
    }
    const db = await this.openDb();
    if (db) {
      const tx = db.transaction(STORE_EDIT_JOURNAL, 'readonly');
      const all = await this.idbReq(tx.objectStore(STORE_EDIT_JOURNAL).getAll()) as DurableEditJournalEntry[];
      const entries = all.filter((entry) => entry.projectId === projectId);
      for (const entry of entries) {
        if (!validateDurableJournalEntry(entry)) {
          throw new ProjectStoreError(
            'PROJECT_CORRUPTED',
            'Persisted project journal contains a malformed record.',
            'رکورد ژورنال پروژه آسیب‌دیده است.',
          );
        }
        if (
          entry.integrityDigest &&
          entry.integrityDigest !== buildDurableJournalIntegrityDigest(entry)
        ) {
          throw new ProjectStoreError(
            'PROJECT_CORRUPTED',
            'Persisted project journal integrity digest mismatch.',
            'امضای یکپارچگی ژورنال پروژه سازگار نیست.',
          );
        }
      }
      return entries.sort((a, b) =>
        (a.projectSequence ?? a.newRevision) - (b.projectSequence ?? b.newRevision),
      );
    }
    const entries = [...this.memJournal.values()].filter((entry) => entry.projectId === projectId);
    for (const entry of entries) {
      if (!validateDurableJournalEntry(entry)) {
        throw new ProjectStoreError(
          'PROJECT_CORRUPTED',
          'Persisted project journal contains a malformed record.',
          'رکورد ژورنال پروژه آسیب‌دیده است.',
        );
      }
      if (
        entry.integrityDigest &&
        entry.integrityDigest !== buildDurableJournalIntegrityDigest(entry)
      ) {
        throw new ProjectStoreError(
          'PROJECT_CORRUPTED',
          'Persisted project journal integrity digest mismatch.',
          'امضای یکپارچگی ژورنال پروژه سازگار نیست.',
        );
      }
    }
    return entries.sort((a, b) =>
      (a.projectSequence ?? a.newRevision) - (b.projectSequence ?? b.newRevision),
    );
  }

  public async getJournalEntriesAfter(
    projectId: string,
    afterSequence: number,
    limit = 100,
  ): Promise<DurableEditJournalEntry[]> {
    if (!Number.isSafeInteger(afterSequence) || afterSequence < 0) {
      throw new ProjectStoreError(
        'VALIDATION_ERROR',
        'Invalid journal sequence cursor.',
        'نشانگر توالی ژورنال نامعتبر است.',
      );
    }
    const safeLimit = Math.min(1000, Math.max(1, Math.trunc(limit)));
    const entries = await this.getDurableEditJournal(projectId);
    return entries
      .filter((entry) => (entry.projectSequence ?? entry.newRevision) > afterSequence)
      .sort((a, b) =>
        (a.projectSequence ?? a.newRevision) - (b.projectSequence ?? b.newRevision),
      )
      .slice(0, safeLimit);
  }

  public async getLatestCommittedJournalRevision(
    projectId: string,
  ): Promise<{ revision: number; sequence: number; operationId: string | null }> {
    const entries = await this.getDurableEditJournal(projectId);
    const committed = entries
      .filter((entry) =>
        entry.operationState === undefined ||
        entry.operationState === 'COMMITTED',
      )
      .sort((a, b) =>
        (b.projectSequence ?? b.newRevision) - (a.projectSequence ?? a.newRevision),
      )[0];
    return {
      revision: committed?.newRevision ?? 0,
      sequence: committed?.projectSequence ?? committed?.newRevision ?? 0,
      operationId: committed?.transactionId ?? null,
    };
  }

  public async findJournalOperation(
    projectId: string,
    operationId: string,
  ): Promise<DurableEditJournalEntry | null> {
    const entries = await this.getDurableEditJournal(projectId);
    return entries.find((entry) => entry.transactionId === operationId) ?? null;
  }

  public async getIncompleteCommitOperations(
    projectId: string,
  ): Promise<readonly DurableCommitOperation[]> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_COMMIT_OPERATIONS, 'readonly');
    const all = await this.idbReq(
      tx.objectStore(STORE_COMMIT_OPERATIONS).getAll(),
    ) as DurableCommitOperation[];
    return all.filter((operation) =>
      operation.projectId === projectId &&
      operation.state !== 'COMMITTED',
    );
  }

  public async validateProjectJournal(projectId: string): Promise<{
    readonly valid: boolean;
    readonly missingSequences: readonly number[];
    readonly duplicateSequences: readonly number[];
    readonly missingRevisionReferences: readonly string[];
  }> {
    const entries = await this.getDurableEditJournal(projectId);
    return validateDurableJournalSequence(entries);
  }

  public async saveDurableEditCheckpoint(checkpoint: DurableEditCheckpoint): Promise<void> {
    const db = await this.openDb();
    if (db) {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_EDIT_CHECKPOINTS, 'readwrite');
        const store = tx.objectStore(STORE_EDIT_CHECKPOINTS);
        store.put(structuredClone(checkpoint));
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      return;
    }
    this.memCheckpoints.set(checkpoint.projectId, checkpoint);
  }

  public async getDurableEditCheckpoint(projectId: string): Promise<DurableEditCheckpoint | null> {
    const db = await this.openDb();
    if (db) {
      const tx = db.transaction(STORE_EDIT_CHECKPOINTS, 'readonly');
      const result = await this.idbReq(tx.objectStore(STORE_EDIT_CHECKPOINTS).get(projectId)) as
        | DurableEditCheckpoint
        | undefined;
      return result ?? null;
    }
    return this.memCheckpoints.get(projectId) ?? null;
  }

  public async createProjectCheckpoint(params: {
    readonly projectId: string;
    readonly checkpointId?: string;
    readonly nowMs?: number;
  }): Promise<ProjectCheckpointRecord> {
    const db = await this.openDb();
    const tx = db.transaction(
      [STORE_PROJECTS, STORE_AUDIO_BLOBS, STORE_EDIT_JOURNAL, STORE_COMMIT_OPERATIONS, STORE_PROJECT_CHECKPOINTS],
      'readonly',
    );
    const project = await this.idbReq(
      tx.objectStore(STORE_PROJECTS).get(params.projectId),
    ) as PersistedProjectRecord | undefined;
    if (!isPersistedProjectRecordValid(project)) {
      throw new ProjectStoreError(
        'PROJECT_NOT_FOUND',
        'Project checkpoint source was not found or was corrupted.',
        'پروژهٔ مبنای نقطه بازیابی یافت نشد.',
      );
    }
    const blob = await this.idbReq(
      tx.objectStore(STORE_AUDIO_BLOBS).get(project.audioBlobId),
    ) as PersistedAudioBlobRecord | undefined;
    if (!blob || !(blob.blob instanceof Blob)) {
      throw new ProjectStoreError(
        'AUDIO_BLOB_MISSING',
        'Project checkpoint source asset is missing.',
        'فایل صوتی مبنای نقطه بازیابی یافت نشد.',
      );
    }
    await verifySourceAssetIntegrity({
      blob: blob.blob,
      sourceFileSizeBytes: project.sourceFileSizeBytes,
      sourceSha256: project.sourceSha256,
      sourceIntegrityState: project.sourceIntegrityState,
      blobSha256: blob.sha256,
    });

    const journalEntries = await this.getDurableEditJournal(params.projectId);
    const commitOperations = await this.idbReq(
      tx.objectStore(STORE_COMMIT_OPERATIONS).getAll(),
    ) as DurableCommitOperation[];
    const pendingOperations = commitOperations.filter((operation) =>
      operation.projectId === params.projectId &&
      operation.state !== 'COMMITTED',
    );

    const existingCheckpoints = await this.listProjectCheckpoints(params.projectId);
    const latest = existingCheckpoints
      .filter((checkpoint) => checkpoint.lifecycleState === 'VALID')
      .sort((a, b) =>
        b.coveredJournalSequence - a.coveredJournalSequence ||
        b.createdAtMs - a.createdAtMs,
      )[0];
    const checkpointId =
      params.checkpointId ??
      `chk_${params.projectId}_${project.editRevision ?? 0}_${params.nowMs ?? Date.now()}`;
    const pending = await buildProjectCheckpoint({
      project,
      journalEntries,
      pendingOperations,
      checkpointId,
      parentCheckpointId: latest?.checkpointId ?? null,
      nowMs: params.nowMs,
      sourceAssetId: project.audioBlobId,
      sourceAudioHash: project.sourceSha256 ?? blob.sha256,
    });

    const writeTx = db.transaction(STORE_PROJECT_CHECKPOINTS, 'readwrite');
    writeTx.objectStore(STORE_PROJECT_CHECKPOINTS).put(structuredClone(pending));
    await new Promise<void>((resolve, reject) => {
      writeTx.oncomplete = () => resolve();
      writeTx.onerror = () => reject(writeTx.error ?? new Error('Checkpoint staging failed.'));
      writeTx.onabort = () => reject(writeTx.error ?? new Error('Checkpoint staging aborted.'));
    });

    const valid: ProjectCheckpointRecord = {
      ...pending,
      lifecycleState: 'VALID',
      integrityDigest: pending.snapshotDigest ?? pending.integrityDigest,
    };
    await verifyProjectCheckpoint(valid);
    const promoteTx = db.transaction(STORE_PROJECT_CHECKPOINTS, 'readwrite');
    promoteTx.objectStore(STORE_PROJECT_CHECKPOINTS).put(structuredClone(valid));
    await new Promise<void>((resolve, reject) => {
      promoteTx.oncomplete = () => resolve();
      promoteTx.onerror = () => reject(promoteTx.error ?? new Error('Checkpoint promotion failed.'));
      promoteTx.onabort = () => reject(promoteTx.error ?? new Error('Checkpoint promotion aborted.'));
    });
    return valid;
  }

  public async listProjectCheckpoints(projectId: string): Promise<readonly ProjectCheckpointRecord[]> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_PROJECT_CHECKPOINTS, 'readonly');
    const all = await this.idbReq(
      tx.objectStore(STORE_PROJECT_CHECKPOINTS).getAll(),
    ) as ProjectCheckpointRecord[];
    return all
      .filter((checkpoint) => checkpoint.projectId === projectId)
      .sort((a, b) =>
        b.coveredJournalSequence - a.coveredJournalSequence ||
        b.createdAtMs - a.createdAtMs,
      );
  }

  public async selectProjectCheckpoint(projectId: string): Promise<ProjectCheckpointSelectionResult> {
    const checkpoints = await this.listProjectCheckpoints(projectId);
    return selectLatestVerifiedCheckpoint([...checkpoints], projectId);
  }

  public async reconstructProjectCandidate(params: {
    readonly projectId: string;
  }): Promise<ProjectCheckpointCandidate> {
    const selection = await this.selectProjectCheckpoint(params.projectId);
    if (!selection.checkpoint) {
      throw new ProjectStoreError(
        'PROJECT_CORRUPTED',
        'No valid project checkpoint is available.',
        'هیچ نقطهٔ بازیابی معتبر برای پروژه یافت نشد.',
      );
    }
    const checkpoint = await verifyProjectCheckpoint(selection.checkpoint);
    const journalEntries = await this.getDurableEditJournal(params.projectId);
    const db = await this.openDb();
    const tx = db.transaction(STORE_AUDIO_BLOBS, 'readonly');
    const allBlobs = await this.idbReq(
      tx.objectStore(STORE_AUDIO_BLOBS).getAll(),
    ) as PersistedAudioBlobRecord[];
    return reconstructProjectCheckpoint({
      checkpoint,
      journalEntries,
      availableAssetIds: new Set(allBlobs.map((blob) => blob.blobId)),
    });
  }

  public async inspectProjectRecovery(projectId: string): Promise<ProjectRecoveryInspection> {
    try {
      const db = await this.openDb();
      const project = await this.idbReq(
        db.transaction(STORE_PROJECTS, 'readonly').objectStore(STORE_PROJECTS).get(projectId),
      ) as PersistedProjectRecord | undefined;
      if (!isPersistedProjectRecordValid(project)) {
        return {
          state: 'MANUAL_INTERVENTION_REQUIRED',
          interruptedOperationIds: [],
          selectedCheckpointId: null,
          startingRevision: 0,
          failureCode: 'INVALID_REVISION',
          failureMessage: 'Authoritative project metadata is missing or corrupted.',
          manualInterventionRequired: true,
        };
      }

      const startingRevision = project.editRevision ?? 0;
      const incomplete = await this.getIncompleteCommitOperations(projectId);
      let journalValid = true;
      try {
        const journalValidation = await this.validateProjectJournal(projectId);
        journalValid = journalValidation.valid;
      } catch {
        journalValid = false;
      }
      const selection = await this.selectProjectCheckpoint(projectId);
      const checkpoints = await this.listProjectCheckpoints(projectId);
      const pendingCheckpoints = checkpoints.filter(
        (checkpoint) => checkpoint.lifecycleState === 'PENDING',
      );
      const failedCheckpoints = checkpoints.filter(
        (checkpoint) => checkpoint.lifecycleState === 'FAILED',
      );
      const interruptedIds = incomplete.map((operation) => operation.operationId);
      const checkpointInterruptedIds = pendingCheckpoints.map(
        (checkpoint) => `checkpoint:${checkpoint.checkpointId}`,
      );
      if (checkpointInterruptedIds.length > 0) {
        interruptedIds.push(...checkpointInterruptedIds);
      }

      const audioBlob = await this.idbReq(
        db.transaction(STORE_AUDIO_BLOBS, 'readonly').objectStore(STORE_AUDIO_BLOBS).get(project.audioBlobId),
      ) as PersistedAudioBlobRecord | undefined;
      if (!audioBlob || !(audioBlob.blob instanceof Blob)) {
        return {
          state: 'MANUAL_INTERVENTION_REQUIRED',
          interruptedOperationIds: interruptedIds,
          selectedCheckpointId: selection.checkpoint?.checkpointId ?? null,
          startingRevision,
          failureCode: 'MISSING_ASSET',
          failureMessage: 'The authoritative project source asset is missing.',
          manualInterventionRequired: true,
        };
      }

      if (project.latestJournalSequence !== undefined &&
        project.latestJournalSequence !== startingRevision) {
        return {
          state: 'MANUAL_INTERVENTION_REQUIRED',
          interruptedOperationIds: interruptedIds,
          selectedCheckpointId: selection.checkpoint?.checkpointId ?? null,
          startingRevision,
          failureCode: 'INVALID_REVISION',
          failureMessage: 'The project revision pointer is inconsistent with journal history.',
          manualInterventionRequired: true,
        };
      }

      if (failedCheckpoints.length > 0) {
        return {
          state: 'MANUAL_INTERVENTION_REQUIRED',
          interruptedOperationIds: interruptedIds,
          selectedCheckpointId: selection.checkpoint?.checkpointId ?? null,
          startingRevision,
          failureCode: 'CORRUPT_CHECKPOINT',
          failureMessage: 'A project checkpoint is in a failed lifecycle state.',
          manualInterventionRequired: true,
        };
      }
      if (!journalValid) {
        return {
          state: 'MANUAL_INTERVENTION_REQUIRED',
          interruptedOperationIds: interruptedIds,
          selectedCheckpointId: selection.checkpoint?.checkpointId ?? null,
          startingRevision,
          failureCode: 'CORRUPT_JOURNAL',
          failureMessage: 'The project journal is malformed or has missing sequence data.',
          manualInterventionRequired: true,
        };
      }
      if (interruptedIds.length > 0) {
        return {
          state: 'INTERRUPTED_OPERATIONS_FOUND',
          interruptedOperationIds: interruptedIds,
          selectedCheckpointId: selection.checkpoint?.checkpointId ?? null,
          startingRevision,
          failureCode: 'PENDING_COMMIT',
          failureMessage: 'Durable commit operations remain incomplete.',
          manualInterventionRequired: false,
        };
      }
      return {
        state: 'NOT_REQUIRED',
        interruptedOperationIds: [],
        selectedCheckpointId: selection.checkpoint?.checkpointId ?? null,
        startingRevision,
        manualInterventionRequired: false,
      };
    } catch (err) {
      return {
        state: 'MANUAL_INTERVENTION_REQUIRED',
        interruptedOperationIds: [],
        selectedCheckpointId: null,
        startingRevision: 0,
        failureCode: 'STORAGE_UNAVAILABLE',
        failureMessage: err instanceof Error ? err.message : 'Recovery storage unavailable.',
        manualInterventionRequired: true,
      };
    }
  }

  private async persistRecoveryOutcome(
    outcome: ProjectRecoveryOutcome,
  ): Promise<void> {
    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_RECOVERY_OUTCOMES, 'readwrite');
      tx.objectStore(STORE_RECOVERY_OUTCOMES).put(structuredClone(outcome));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Recovery outcome write failed.'));
      tx.onabort = () => reject(tx.error ?? new Error('Recovery outcome write aborted.'));
    });
  }

  public async executeProjectRecovery(
    projectId: string,
  ): Promise<ProjectRecoveryExecutionResult> {
    const previousTask = this.recoveryQueues.get(projectId) ?? Promise.resolve(null);
    let task: Promise<ProjectRecoveryExecutionResult>;
    task = previousTask
      .catch(() => null)
      .then(async () => {
        const nowMs = Date.now();
        const attemptId = createRecoveryAttemptId(projectId, nowMs);
        const inspection = await this.inspectProjectRecovery(projectId);

        if (inspection.state === 'NOT_REQUIRED') {
          const outcome: ProjectRecoveryExecutionResult = {
            attemptId,
            projectId,
            state: 'NOT_REQUIRED',
            selectedCheckpointId: inspection.selectedCheckpointId,
            startingRevision: inspection.startingRevision,
            resultingRevision: inspection.startingRevision,
            examinedOperationIds: [],
            skippedOperationIds: [],
            completedAtMs: nowMs,
            manualInterventionRequired: false,
            reconstructed: false,
            promoted: false,
          };
          await this.persistRecoveryOutcome(outcome);
          return outcome;
        }

        if (inspection.state === 'MANUAL_INTERVENTION_REQUIRED') {
          const outcome: ProjectRecoveryExecutionResult = {
            attemptId,
            projectId,
            state: 'MANUAL_INTERVENTION_REQUIRED',
            selectedCheckpointId: inspection.selectedCheckpointId,
            startingRevision: inspection.startingRevision,
            resultingRevision: null,
            examinedOperationIds: inspection.interruptedOperationIds,
            skippedOperationIds: inspection.interruptedOperationIds,
            completedAtMs: nowMs,
            failureCode: inspection.failureCode,
            failureMessage: inspection.failureMessage,
            manualInterventionRequired: true,
            reconstructed: false,
            promoted: false,
          };
          await this.persistRecoveryOutcome(outcome);
          return outcome;
        }

        if (inspection.state !== 'INTERRUPTED_OPERATIONS_FOUND') {
          const outcome: ProjectRecoveryExecutionResult = {
            attemptId,
            projectId,
            state: 'RECOVERY_FAILED',
            selectedCheckpointId: inspection.selectedCheckpointId,
            startingRevision: inspection.startingRevision,
            resultingRevision: null,
            examinedOperationIds: inspection.interruptedOperationIds,
            skippedOperationIds: inspection.interruptedOperationIds,
            completedAtMs: nowMs,
            failureCode: 'UNKNOWN',
            failureMessage: 'Recovery inspection reached an unsupported state.',
            manualInterventionRequired: true,
            reconstructed: false,
            promoted: false,
          };
          await this.persistRecoveryOutcome(outcome);
          return outcome;
        }

        const db = await this.openDb();
        const project = await this.idbReq(
          db.transaction(STORE_PROJECTS, 'readonly').objectStore(STORE_PROJECTS).get(projectId),
        ) as PersistedProjectRecord | undefined;
        if (!isPersistedProjectRecordValid(project)) {
          const outcome: ProjectRecoveryExecutionResult = {
            attemptId,
            projectId,
            state: 'MANUAL_INTERVENTION_REQUIRED',
            selectedCheckpointId: inspection.selectedCheckpointId,
            startingRevision: inspection.startingRevision,
            resultingRevision: null,
            examinedOperationIds: inspection.interruptedOperationIds,
            skippedOperationIds: inspection.interruptedOperationIds,
            completedAtMs: nowMs,
            failureCode: 'INVALID_REVISION',
            failureMessage: 'Authoritative project metadata changed or became invalid.',
            manualInterventionRequired: true,
            reconstructed: false,
            promoted: false,
          };
          await this.persistRecoveryOutcome(outcome);
          return outcome;
        }

        const incomplete = await this.getIncompleteCommitOperations(projectId);
        const journalEntries = await this.getDurableEditJournal(projectId);
        const remaining: DurableCommitOperation[] = [];
        const abandoned: DurableCommitOperation[] = [];
        const completed: DurableCommitOperation[] = [];

        for (const operation of incomplete) {
          const journalEntry = journalEntries.find(
            (entry) => entry.transactionId === operation.operationId,
          );
          if (
            journalEntry &&
            project.editRevision === operation.newRevision &&
            project.latestEditTransactionId === operation.operationId &&
            journalEntry.newRevision === operation.newRevision
          ) {
            completed.push(operation);
          } else if (
            !journalEntry &&
            project.editRevision === operation.previousRevision
          ) {
            abandoned.push(operation);
          } else {
            remaining.push(operation);
          }
        }

        if (remaining.length > 0) {
          const outcome: ProjectRecoveryExecutionResult = {
            attemptId,
            projectId,
            state: 'MANUAL_INTERVENTION_REQUIRED',
            selectedCheckpointId: inspection.selectedCheckpointId,
            startingRevision: inspection.startingRevision,
            resultingRevision: null,
            examinedOperationIds: inspection.interruptedOperationIds,
            skippedOperationIds: remaining.map((operation) => operation.operationId),
            completedAtMs: nowMs,
            failureCode: 'PENDING_COMMIT',
            failureMessage: 'Interrupted commit evidence is incomplete or ambiguous.',
            manualInterventionRequired: true,
            reconstructed: false,
            promoted: false,
          };
          await this.persistRecoveryOutcome(outcome);
          return outcome;
        }

        const checkpoints = await this.listProjectCheckpoints(projectId);
        const pendingCheckpoints = checkpoints.filter(
          (checkpoint) => checkpoint.lifecycleState === 'PENDING',
        );
        let candidateForPromotion: PersistedProjectRecord | null = null;
        let reconstructed = false;
        if (inspection.selectedCheckpointId) {
          try {
            const candidate = await this.reconstructProjectCandidate({ projectId });
            if (
              candidate.project.editRevision !== undefined &&
              candidate.project.editRevision > inspection.startingRevision &&
              candidate.project.id === projectId
            ) {
              candidateForPromotion = candidate.project;
              reconstructed = true;
            } else if (candidate.appliedJournalEntries.length > 0) {
              reconstructed = true;
            }
          } catch (err) {
            const outcome: ProjectRecoveryExecutionResult = {
              attemptId,
              projectId,
              state: 'MANUAL_INTERVENTION_REQUIRED',
              selectedCheckpointId: inspection.selectedCheckpointId,
              startingRevision: inspection.startingRevision,
              resultingRevision: null,
              examinedOperationIds: inspection.interruptedOperationIds,
              skippedOperationIds: inspection.interruptedOperationIds,
              completedAtMs: nowMs,
              failureCode:
                err instanceof ProjectStoreError && err.code === 'PROJECT_CORRUPTED'
                  ? 'CORRUPT_CHECKPOINT'
                  : 'UNSUPPORTED_MUTATION',
              failureMessage: 'The verified checkpoint could not be reconstructed safely.',
              manualInterventionRequired: true,
              reconstructed: false,
              promoted: false,
            };
            await this.persistRecoveryOutcome(outcome);
            return outcome;
          }
        }

        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(
            [STORE_PROJECTS, STORE_COMMIT_OPERATIONS, STORE_PROJECT_CHECKPOINTS],
            'readwrite',
          );
          const projectStore = tx.objectStore(STORE_PROJECTS);
          const commitStore = tx.objectStore(STORE_COMMIT_OPERATIONS);
          const checkpointStore = tx.objectStore(STORE_PROJECT_CHECKPOINTS);
          const projectRequest = projectStore.get(projectId);
          projectRequest.onsuccess = () => {
            const current = projectRequest.result as PersistedProjectRecord | undefined;
            if (!isPersistedProjectRecordValid(current) ||
              current.editRevision !== inspection.startingRevision) {
              tx.abort();
              return;
            }

            if (candidateForPromotion) {
              if (candidateForPromotion.editRevision === undefined ||
                candidateForPromotion.editRevision <= inspection.startingRevision) {
                tx.abort();
                return;
              }
              projectStore.put(structuredClone(candidateForPromotion));
            }

            for (const operation of completed) {
              const verifying = transitionDurableCommit(operation, 'VERIFYING');
              const committed = transitionDurableCommit(verifying, 'COMMITTED');
              commitStore.put(structuredClone(committed));
            }
            for (const operation of abandoned) {
              commitStore.put(structuredClone(
                transitionDurableCommit(
                  operation,
                  'ABORTED',
                  nowMs,
                  {
                    code: 'RECOVERY_REQUIRED',
                    message: 'Interrupted non-authoritative commit was safely abandoned.',
                  },
                ),
              ));
            }
            for (const checkpoint of pendingCheckpoints) {
              checkpointStore.delete(checkpoint.checkpointId);
            }
          };
          projectRequest.onerror = () => tx.abort();
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('Recovery finalization transaction failed.'));
          tx.onabort = () => reject(tx.error ?? new Error('Recovery finalization transaction aborted.'));
        });

        const outcome: ProjectRecoveryExecutionResult = {
          attemptId,
          projectId,
          state: 'RECOVERY_COMPLETED',
          selectedCheckpointId: inspection.selectedCheckpointId,
          startingRevision: inspection.startingRevision,
          resultingRevision:
            candidateForPromotion?.editRevision ??
            project.editRevision ??
            inspection.startingRevision,
          examinedOperationIds: inspection.interruptedOperationIds,
          skippedOperationIds: abandoned.map((operation) => operation.operationId),
          completedAtMs: Date.now(),
          manualInterventionRequired: false,
          reconstructed,
          promoted: candidateForPromotion !== null,
        };
        await this.persistRecoveryOutcome(outcome);
        return outcome;
      });
    this.recoveryQueues.set(projectId, task);
    try {
      return await task;
    } finally {
      if (this.recoveryQueues.get(projectId) === task) {
        this.recoveryQueues.delete(projectId);
      }
    }
  }

  public async getRecoveryOutcome(attemptId: string): Promise<ProjectRecoveryOutcome | null> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_RECOVERY_OUTCOMES, 'readonly');
    const result = await this.idbReq(
      tx.objectStore(STORE_RECOVERY_OUTCOMES).get(attemptId),
    ) as ProjectRecoveryOutcome | undefined;
    return result ?? null;
  }

  public async saveProjectHistory(
    projectId: string,
    history: DurableProjectHistoryRecord,
  ): Promise<void> {
    if (history.projectId !== projectId) {
      throw new ProjectStoreError(
        'VALIDATION_ERROR',
        'History project identifier mismatch.',
        'شناسهٔ تاریخچه و پروژه سازگار نیست.',
      );
    }
    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECT_HISTORY, 'readwrite');
      tx.objectStore(STORE_PROJECT_HISTORY).put(structuredClone(history));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('History persistence failed.'));
      tx.onabort = () => reject(tx.error ?? new Error('History transaction aborted.'));
    });
  }

  public async getProjectHistory(
    projectId: string,
  ): Promise<DurableProjectHistoryRecord | null> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_PROJECT_HISTORY, 'readonly');
    const result = await this.idbReq(
      tx.objectStore(STORE_PROJECT_HISTORY).get(projectId),
    ) as DurableProjectHistoryRecord | undefined;
    if (!result) return null;
    if (result.projectId !== projectId || result.schemaVersion !== '1.0.0') {
      throw new ProjectStoreError(
        'PROJECT_CORRUPTED',
        'Persisted project history is invalid.',
        'تاریخچهٔ پروژه ذخیره‌شده نامعتبر است.',
      );
    }
    return result;
  }

  public async prepareRestoreCandidate(params: {
    readonly restoreAttemptId: string;
    readonly restoredProject: Record<string, unknown>;
    readonly sourceAssets: Readonly<Record<string, Uint8Array>>;
  }): Promise<RestoreCandidateRecord> {
    const nowMs = Date.now();
    const originalProjectId =
      typeof params.restoredProject.projectId === 'string'
        ? params.restoredProject.projectId
        : `backup_${nowMs}`;
    const candidateId = `restore_candidate_${nowMs}_${originalProjectId}`;
    const candidate: RestoreCandidateRecord = {
      candidateId,
      restoreAttemptId: params.restoreAttemptId,
      originalProjectId,
      targetProjectId: candidateId,
      state: 'CANDIDATE_VERIFICATION',
      restoredProject: structuredClone(params.restoredProject),
      sourceAssets: Object.fromEntries(
        Object.entries(params.sourceAssets).map(([name, bytes]) =>
          [name, new Uint8Array(bytes)],
        ),
      ),
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };
    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_RESTORE_CANDIDATES, 'readwrite');
      tx.objectStore(STORE_RESTORE_CANDIDATES).put(structuredClone(candidate));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Restore candidate write failed.'));
      tx.onabort = () => reject(tx.error ?? new Error('Restore candidate write aborted.'));
    });
    return candidate;
  }

  public async getRestoreCandidate(candidateId: string): Promise<RestoreCandidateRecord | null> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_RESTORE_CANDIDATES, 'readonly');
    const result = await this.idbReq(
      tx.objectStore(STORE_RESTORE_CANDIDATES).get(candidateId),
    ) as RestoreCandidateRecord | undefined;
    return result ?? null;
  }

  public async promoteRestoreCandidateAsNewProject(
    candidateId: string,
  ): Promise<{ readonly project: PersistedProjectRecord; readonly candidateId: string }> {
    const candidate = await this.getRestoreCandidate(candidateId);
    if (!candidate) {
      throw new ProjectStoreError(
        'PROJECT_NOT_FOUND',
        'Restore candidate was not found.',
        'کاندید بازیابی یافت نشد.',
      );
    }
    const entries = Object.entries(candidate.sourceAssets);
    if (entries.length === 0) {
      throw new ProjectStoreError(
        'AUDIO_BLOB_MISSING',
        'Restore candidate has no source asset.',
        'کاندید بازیابی فاقد فایل صوتی است.',
      );
    }
    const [fileName, bytes] = entries[0];
    const restoredName =
      typeof candidate.restoredProject.projectName === 'string'
        ? candidate.restoredProject.projectName
        : 'Restored Project';
    const lowerName = fileName.toLowerCase();
    const detectedContainer =
      lowerName.endsWith('.mp3') ? 'mp3'
        : lowerName.endsWith('.ogg') ? 'ogg'
          : lowerName.endsWith('.webm') ? 'webm'
            : 'wav';
    const fileBuffer = new Uint8Array(bytes).buffer;
    const file = new File([fileBuffer], fileName, {
      type: detectedContainer === 'mp3'
        ? 'audio/mpeg'
        : detectedContainer === 'ogg'
          ? 'audio/ogg'
          : detectedContainer === 'webm'
            ? 'audio/webm'
            : 'audio/wav',
    });
    const project = await this.createProjectFromImportedAudio({
      name: restoredName,
      file,
      detectedContainer,
      durationSec: 0,
      sampleRate: 48000,
      tracks: [],
      tokens: [],
      recommendations: [],
      waveformPreviewPeaks: null,
    });
    const promoted = await this.getProjectWithAudio(project.id);
    if (promoted.record.id !== project.id) {
      throw new ProjectStoreError(
        'PROJECT_CORRUPTED',
        'Promoted restore project failed post-promotion verification.',
        'پروژهٔ بازیابی‌شده پس از ارتقا تأیید نشد.',
      );
    }
    const db = await this.openDb();
    const updatedCandidate: RestoreCandidateRecord = {
      ...candidate,
      state: 'RESTORE_COMPLETED',
      targetProjectId: project.id,
      promotedProjectId: project.id,
      updatedAtMs: Date.now(),
    };
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_RESTORE_CANDIDATES, 'readwrite');
      tx.objectStore(STORE_RESTORE_CANDIDATES).put(structuredClone(updatedCandidate));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Restore completion write failed.'));
      tx.onabort = () => reject(tx.error ?? new Error('Restore completion write aborted.'));
    });
    return { project, candidateId };
  }

  public async listProjects(options?: {
    readonly ownerAccountId?: string | null;
  }): Promise<{
    projects: PersistedProjectSummary[];
    corruptedCount: number;
  }> {
    try {
      const db = await this.openDb();
      let rawRecords: unknown[] = [];
      if (db) {
        const tx = db.transaction(STORE_PROJECTS, 'readonly');
        rawRecords = await this.idbReq(tx.objectStore(STORE_PROJECTS).getAll());
      } else {
        rawRecords = Array.from(this.memProjects.values());
      }

      const projects: PersistedProjectSummary[] = [];
      let corruptedCount = 0;
      for (const rec of rawRecords) {
        if (isPersistedProjectRecordValid(rec)) {
          // AC-10-006 Path A — logical owner namespace filter when logged in / logged out.
          if (options && 'ownerAccountId' in (options ?? {})) {
            const wanted = options.ownerAccountId ?? null;
            const actual = rec.ownerAccountId ?? null;
            if (wanted == null) {
              if (actual != null && actual !== '') continue;
            } else if (actual !== wanted) {
              continue;
            }
          }
          projects.push(toSummary(rec));
        } else {
          corruptedCount++;
        }
      }
      return { projects, corruptedCount };
    } catch (err) {
      throw classifyStorageError(err);
    }
  }

  public async getProjectWithAudio(projectId: string): Promise<{
    record: PersistedProjectRecord;
    audioFile: File;
  }> {
    try {
      const db = await this.openDb();
      let rawRecord: unknown;
      let blobRec: PersistedAudioBlobRecord | undefined;

      if (db) {
        const tx = db.transaction([STORE_PROJECTS, STORE_AUDIO_BLOBS], 'readonly');
        rawRecord = await this.idbReq(tx.objectStore(STORE_PROJECTS).get(projectId));
        if (isPersistedProjectRecordValid(rawRecord)) {
          blobRec = await this.idbReq(tx.objectStore(STORE_AUDIO_BLOBS).get(rawRecord.audioBlobId));
        }
      } else {
        rawRecord = this.memProjects.get(projectId);
        if (isPersistedProjectRecordValid(rawRecord)) {
          blobRec = this.memBlobs.get(rawRecord.audioBlobId);
        }
      }

      if (!rawRecord) {
        throw new ProjectStoreError(
          'PROJECT_NOT_FOUND',
          `Project "${projectId}" was not found.`,
          'پروژه درخواستی در حافظه محلی پیدا نشد.',
        );
      }

      if (!isPersistedProjectRecordValid(rawRecord)) {
        throw new ProjectStoreError(
          'PROJECT_CORRUPTED',
          `Project "${projectId}" metadata is corrupted.`,
          'ساختار ذخیره‌شده این پروژه دچار آسیب شده و قابل بازکردن نیست.',
        );
      }

      if (!blobRec || !(blobRec.blob instanceof Blob)) {
        throw new ProjectStoreError(
          'AUDIO_BLOB_MISSING',
          `Audio asset "${rawRecord.audioBlobId}" is missing for project "${projectId}".`,
          'فایل صوتی مرتبط با این پروژه در حافظه محلی یافت نشد.',
        );
      }

      await verifySourceAssetIntegrity({
        blob: blobRec.blob,
        sourceFileSizeBytes: rawRecord.sourceFileSizeBytes,
        sourceSha256: rawRecord.sourceSha256,
        sourceIntegrityState: rawRecord.sourceIntegrityState,
        blobSha256: blobRec.sha256,
      });

      const audioFile = new File([blobRec.blob], rawRecord.sourceFileName, {
        type: blobRec.mimeType || 'audio/wav',
        lastModified: rawRecord.createdAtMs,
      });

      // Update lastOpenedAtMs asynchronously without blocking open
      void this.touchLastOpened(rawRecord.id).catch(() => {});

      return { record: rawRecord, audioFile };
    } catch (err) {
      throw classifyStorageError(err);
    }
  }

  public async createProjectFromImportedAudio(params: {
    name: string;
    file: File;
    detectedContainer: string;
    durationSec: number;
    sampleRate: number;
    tracks: Track[];
    tokens: PersianWordToken[];
    recommendations: SmartRecommendation[];
    waveformPreviewPeaks: number[] | null;
    wordDeletionDecisions?: PersistedProjectRecord['wordDeletionDecisions'];
    /** AC-10-006 Path A — stamp logged-in account namespace when present. */
    ownerAccountId?: string | null;
  }): Promise<PersistedProjectRecord> {
    if (!params.file || !(params.file instanceof Blob) || params.file.size <= 0) {
      throw new ProjectStoreError(
        'VALIDATION_ERROR',
        'The source audio file is missing or empty.',
        'فایل صوتی ورودی خالی یا نامعتبر است.',
      );
    }
    if (params.file.size > MAX_IMPORTED_SOURCE_BYTES) {
      throw new ProjectStoreError(
        'VALIDATION_ERROR',
        `Source audio exceeds the ${MAX_IMPORTED_SOURCE_BYTES} byte import limit.`,
        'حجم فایل صوتی از حد مجاز واردات بیشتر است.',
      );
    }
    const normalizedContainer = params.detectedContainer.trim().toLowerCase();
    if (!SUPPORTED_IMPORT_CONTAINERS.has(normalizedContainer)) {
      throw new ProjectStoreError(
        'VALIDATION_ERROR',
        `Unsupported source container "${params.detectedContainer}".`,
        'فرمت فایل صوتی پشتیبانی نمی‌شود.',
      );
    }
    const preflight = await this.preflightProjectWrite(params.file.size);
    if (preflight.decision === 'INSUFFICIENT') {
      throw new ProjectStoreError(
        'STORAGE_QUOTA_EXCEEDED',
        'Estimated storage capacity is insufficient for this source import.',
        'ظرفیت تخمینی ذخیره‌سازی برای این فایل کافی نیست.',
      );
    }
    const nameCheck = validateProjectName(params.name);
    if (!nameCheck.valid) {
      throw new ProjectStoreError(
        'VALIDATION_ERROR',
        nameCheck.errorEn ?? 'Invalid project name',
        nameCheck.errorFa ?? 'نام پروژه نامعتبر است.',
      );
    }

    const nowMs = Date.now();
    const projectId = createProjectId();
    const sha256 = await computeBlobSha256Hex(params.file);
    const blobId = `blob_${sha256.slice(0, 24)}`;

    let db: IDBDatabase;
    try {
      db = await this.openDb();
    } catch (err) {
      throw classifyStorageError(err);
    }
    const storageState = 'indexeddb-local' as const;

    const record: PersistedProjectRecord = {
      id: projectId,
      schemaVersion: 1,
      name: nameCheck.trimmed,
      sourceFileName: params.file.name,
      sourceFileType: normalizedContainer,
      sourceFileSizeBytes: params.file.size,
      sourceSha256: sha256,
      sourceIntegrityState: 'VERIFIED',
      audioBlobId: blobId,
      editRevision: 1,
      latestEditTransactionId: `tx_create_${projectId}`,
      latestJournalSequence: 1,
      durationSec: Number.isFinite(params.durationSec) ? Math.max(0, params.durationSec) : 0,
      sampleRate: params.sampleRate,
      trackCount: params.tracks.length,
      wordCount: params.tokens.length,
      pendingSuggestionCount: params.recommendations.filter((r) => r.status === 'Pending').length,
      status: deriveProjectStatus({
        wordCount: params.tokens.length,
        recommendations: params.recommendations,
      }),
      storageState,
      ownerAccountId:
        typeof params.ownerAccountId === 'string' && params.ownerAccountId.trim().length > 0
          ? params.ownerAccountId.trim()
          : params.ownerAccountId === null
            ? null
            : null,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
      lastOpenedAtMs: nowMs,
      waveformPreviewPeaks: params.waveformPreviewPeaks,
      tracks: structuredClone(params.tracks),
      tokens: structuredClone(params.tokens),
      recommendations: structuredClone(params.recommendations),
      wordDeletionDecisions: params.wordDeletionDecisions
        ? structuredClone(params.wordDeletionDecisions)
        : undefined,
      projectPreferences: {
        zoomLevel: 1,
        selectedTrackId: params.tracks[0]?.id ?? null,
        markers: [],
      },
    };

    try {
      if (db) {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(
            [STORE_AUDIO_BLOBS, STORE_PROJECTS, STORE_EDIT_JOURNAL, STORE_COMMIT_OPERATIONS],
            'readwrite',
          );
          const blobStore = tx.objectStore(STORE_AUDIO_BLOBS);
          const projStore = tx.objectStore(STORE_PROJECTS);
          const journalStore = tx.objectStore(STORE_EDIT_JOURNAL);
          const commitStore = tx.objectStore(STORE_COMMIT_OPERATIONS);

          const projectGetReq = projStore.get(projectId);
          projectGetReq.onsuccess = () => {
            if (projectGetReq.result) {
              reject(new ProjectStoreError(
                'PROJECT_ALREADY_EXISTS',
                'The generated project identifier already exists.',
                'شناسهٔ پروژه از قبل وجود دارد.',
              ));
              tx.abort();
              return;
            }

            const getReq = blobStore.get(blobId);
            getReq.onsuccess = () => {
              const existing = getReq.result as PersistedAudioBlobRecord | undefined;
              if (existing) {
                blobStore.put({ ...existing, refCount: (existing.refCount || 0) + 1 });
              } else {
                const newBlob: PersistedAudioBlobRecord = {
                  blobId,
                  sha256,
                  fileName: params.file.name,
                  mimeType: params.file.type || 'audio/wav',
                  sizeBytes: params.file.size,
                  refCount: 1,
                  createdAtMs: nowMs,
                  blob: params.file,
                };
                blobStore.put(newBlob);
              }
              projStore.put(record);
              const createEntry: DurableEditJournalEntry = {
                schemaVersion: '1.0.0',
                transactionId: `tx_create_${projectId}`,
                commitId: `tx_create_${projectId}`,
                projectId,
                sourceAssetId: blobId,
                sourceAudioHash: sha256,
                operationType: 'PROJECT_CREATE',
                decisionId: null,
                tokenIds: [],
                previousRevision: 0,
                newRevision: 1,
                projectSequence: 1,
                operationState: 'COMMITTED',
                parentOperationId: null,
                completedAtMs: nowMs,
                snapshotId: null,
                snapshotDigest: null,
                payloadDigest: sha256,
                createdAtMs: nowMs,
                provenance: 'SYSTEM',
                validationStatus: 'VALID',
              };
              const entryWithDigest: DurableEditJournalEntry = {
                ...createEntry,
                integrityDigest: buildDurableJournalIntegrityDigest(createEntry),
              };
              journalStore.put(structuredClone(entryWithDigest));
              let createCommit = createDurableCommitOperation({
                operationId: entryWithDigest.transactionId,
                projectId,
                sourceAssetId: blobId,
                sourceAudioHash: sha256,
                payloadDigest: entryWithDigest.payloadDigest,
                previousRevision: 0,
                newRevision: 1,
                nowMs,
              });
              createCommit = transitionDurableCommit(createCommit, 'VALIDATED', nowMs);
              createCommit = transitionDurableCommit(createCommit, 'PREPARING', nowMs);
              createCommit = transitionDurableCommit(createCommit, 'WRITING', nowMs);
              createCommit = transitionDurableCommit(createCommit, 'VERIFYING', nowMs);
              createCommit = transitionDurableCommit(createCommit, 'COMMITTED', nowMs);
              commitStore.put(structuredClone(createCommit));
            };
            getReq.onerror = () => reject(getReq.error);
          };
          projectGetReq.onerror = () => reject(projectGetReq.error);
          tx.oncomplete = () => {
            const verifyTx = db.transaction(
              [STORE_PROJECTS, STORE_AUDIO_BLOBS, STORE_EDIT_JOURNAL, STORE_COMMIT_OPERATIONS],
              'readonly',
            );
            const verifyProject = verifyTx.objectStore(STORE_PROJECTS).get(projectId);
            verifyProject.onsuccess = () => {
              const storedProject = verifyProject.result as PersistedProjectRecord | undefined;
              if (!storedProject || storedProject.sourceSha256 !== sha256) {
                reject(new ProjectStoreError(
                  'PROJECT_CORRUPTED',
                  'Persisted project metadata could not be verified after import.',
                  'فرادادهٔ پروژه پس از واردات تأیید نشد.',
                ));
                return;
              }
              const verifyBlob = verifyTx.objectStore(STORE_AUDIO_BLOBS).get(blobId);
              verifyBlob.onsuccess = () => {
                const storedBlob = verifyBlob.result as PersistedAudioBlobRecord | undefined;
                if (
                  !storedBlob ||
                  storedBlob.sha256 !== sha256 ||
                  storedBlob.sizeBytes !== params.file.size ||
                  !(storedBlob.blob instanceof Blob)
                ) {
                  reject(new ProjectStoreError(
                    'AUDIO_BLOB_MISSING',
                    'Persisted source asset could not be verified after import.',
                    'فایل صوتی پس از واردات تأیید نشد.',
                  ));
                  return;
                }
                const verifyJournal = verifyTx.objectStore(STORE_EDIT_JOURNAL).get(`tx_create_${projectId}`);
                verifyJournal.onsuccess = () => {
                  const storedEntry = verifyJournal.result as DurableEditJournalEntry | undefined;
                  if (
                    !storedEntry ||
                    !validateDurableJournalEntry(storedEntry) ||
                    storedEntry.projectSequence !== 1 ||
                    storedEntry.newRevision !== 1 ||
                    storedEntry.operationState !== 'COMMITTED'
                  ) {
                    reject(new ProjectStoreError(
                      'PROJECT_CORRUPTED',
                      'Project creation journal record could not be verified.',
                      'رکورد ژورنال ایجاد پروژه تأیید نشد.',
                    ));
                    return;
                  }
                  resolve();
                };
                verifyJournal.onerror = () =>
                  reject(verifyJournal.error ?? new Error('Failed to verify project journal.'));
              };
              verifyBlob.onerror = () =>
                reject(verifyBlob.error ?? new Error('Failed to verify persisted source asset.'));
            };
            verifyProject.onerror = () =>
              reject(verifyProject.error ?? new Error('Failed to verify persisted project.'));
          };
          tx.onerror = () => reject(tx.error ?? new Error('Transaction failed'));
          tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
        });
      } else {
        const existing = this.memBlobs.get(blobId);
        if (existing) {
          this.memBlobs.set(blobId, { ...existing, refCount: existing.refCount + 1 });
        } else {
          this.memBlobs.set(blobId, {
            blobId,
            sha256,
            fileName: params.file.name,
            mimeType: params.file.type || 'audio/wav',
            sizeBytes: params.file.size,
            refCount: 1,
            createdAtMs: nowMs,
            blob: params.file,
          });
        }
        this.memProjects.set(projectId, record);
      }
      return record;
    } catch (err) {
      throw classifyStorageError(err);
    }
  }

  public async replaceProjectSourceAudio(params: {
    projectId: string;
    expectedRevision: number;
    file: File;
    detectedContainer: string;
    durationSec: number;
    sampleRate: number;
    tracks: Track[];
    tokens: PersianWordToken[];
    recommendations: SmartRecommendation[];
    waveformPreviewPeaks: number[] | null;
    name?: string;
  }): Promise<PersistedProjectRecord> {
    if (!(params.file instanceof Blob) || params.file.size <= 0) {
      throw new ProjectStoreError(
        'VALIDATION_ERROR',
        'Replacement source audio is missing or empty.',
        'فایل صوتی جایگزین خالی یا نامعتبر است.',
      );
    }
    if (params.file.size > MAX_IMPORTED_SOURCE_BYTES) {
      throw new ProjectStoreError(
        'VALIDATION_ERROR',
        'Replacement source audio exceeds the import limit.',
        'حجم فایل صوتی جایگزین از حد مجاز بیشتر است.',
      );
    }
    const normalizedContainer = params.detectedContainer.trim().toLowerCase();
    if (!SUPPORTED_IMPORT_CONTAINERS.has(normalizedContainer)) {
      throw new ProjectStoreError(
        'VALIDATION_ERROR',
        `Unsupported replacement source container "${params.detectedContainer}".`,
        'فرمت فایل صوتی جایگزین پشتیبانی نمی‌شود.',
      );
    }

    const sha256 = await computeBlobSha256Hex(params.file);
    const blobId = `blob_${sha256.slice(0, 24)}`;
    const nowMs = Date.now();
    const durationSec = Number.isFinite(params.durationSec) ? Math.max(0, params.durationSec) : 0;
    const sampleRate = Number.isFinite(params.sampleRate) && params.sampleRate > 0
      ? Math.round(params.sampleRate)
      : 0;
    if (sampleRate <= 0) {
      throw new ProjectStoreError(
        'VALIDATION_ERROR',
        'Replacement audio sample rate is invalid.',
        'نرخ نمونه‌برداری فایل صوتی جایگزین معتبر نیست.',
      );
    }
    try {
      const preflight = await this.preflightProjectWrite(params.file.size);
      if (preflight.decision === 'INSUFFICIENT') {
        throw new ProjectStoreError(
          'STORAGE_QUOTA_EXCEEDED',
          'Estimated storage capacity is insufficient for source replacement.',
          'ظرفیت تخمینی ذخیره‌سازی برای جایگزینی فایل کافی نیست.',
        );
      }
      const db = await this.openDb();
      if (db) {
        let updated: PersistedProjectRecord | null = null;
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(
            [
              STORE_PROJECTS,
              STORE_AUDIO_BLOBS,
              STORE_EDIT_JOURNAL,
              STORE_COMMIT_OPERATIONS,
              STORE_PROJECT_HISTORY,
              STORE_EDIT_CHECKPOINTS,
              STORE_PROJECT_CHECKPOINTS,
              STORE_RESTORE_CANDIDATES,
            ],
            'readwrite',
          );
          const projectStore = tx.objectStore(STORE_PROJECTS);
          const blobStore = tx.objectStore(STORE_AUDIO_BLOBS);
          const journalStore = tx.objectStore(STORE_EDIT_JOURNAL);
          const commitStore = tx.objectStore(STORE_COMMIT_OPERATIONS);
          const projectReq = projectStore.get(params.projectId);

          projectReq.onsuccess = () => {
            const existing = projectReq.result as PersistedProjectRecord | undefined;
            if (!isPersistedProjectRecordValid(existing)) {
              reject(new ProjectStoreError(
                'PROJECT_NOT_FOUND',
                'Project not found during source replacement.',
                'پروژه برای جایگزینی فایل منبع پیدا نشد.',
              ));
              tx.abort();
              return;
            }
            const previousRevision = existing.editRevision ?? 0;
            if (previousRevision !== params.expectedRevision) {
              reject(new ProjectStoreError(
                'STALE_REVISION',
                'Project revision changed before source replacement.',
                'نسخه پروژه پیش از جایگزینی فایل صوتی تغییر کرده است.',
              ));
              tx.abort();
              return;
            }

            const oldBlobReq = blobStore.get(existing.audioBlobId);
            const newBlobReq = blobStore.get(blobId);
            let oldBlob: PersistedAudioBlobRecord | undefined;
            let newBlob: PersistedAudioBlobRecord | undefined;
            let oldReady = false;
            let newReady = false;

            const finalizeReplacement = () => {
              if (!oldReady || !newReady) return;
              if (!oldBlob || !(oldBlob.blob instanceof Blob)) {
                reject(new ProjectStoreError(
                  'AUDIO_BLOB_MISSING',
                  'The existing source audio blob is missing; replacement was not committed.',
                  'فایل صوتی فعلی پیدا نشد؛ جایگزینی انجام نشد.',
                ));
                tx.abort();
                return;
              }

              const nextRevision = previousRevision + 1;
              const transactionId = `source_replace_${params.projectId}_${nextRevision}_${sha256.slice(0, 16)}`;
              const entry: DurableEditJournalEntry = {
                schemaVersion: '1.0.0',
                transactionId,
                projectId: params.projectId,
                sourceAssetId: blobId,
                sourceAudioHash: sha256,
                operationType: 'SOURCE_REPLACE',
                decisionId: null,
                tokenIds: [],
                previousRevision,
                newRevision: nextRevision,
                snapshotId: null,
                snapshotDigest: null,
                payloadDigest: sha256,
                createdAtMs: nowMs,
                provenance: 'USER',
                validationStatus: 'VALID',
                commitId: transactionId,
                projectSequence: nextRevision,
                operationState: 'COMMITTED',
                parentOperationId: existing.latestEditTransactionId ?? null,
                completedAtMs: nowMs,
              };
              const journalEntry: DurableEditJournalEntry = {
                ...entry,
                integrityDigest: buildDurableJournalIntegrityDigest(entry),
              };
              let operation = createDurableCommitOperation({
                operationId: transactionId,
                projectId: params.projectId,
                sourceAssetId: blobId,
                sourceAudioHash: sha256,
                payloadDigest: sha256,
                previousRevision,
                newRevision: nextRevision,
                nowMs,
              });
              operation = transitionDurableCommit(operation, 'VALIDATED', nowMs);
              operation = transitionDurableCommit(operation, 'PREPARING', nowMs);
              operation = transitionDurableCommit(operation, 'WRITING', nowMs);
              operation = transitionDurableCommit(operation, 'VERIFYING', nowMs);
              operation = transitionDurableCommit(operation, 'COMMITTED', nowMs);

              if (existing.audioBlobId !== blobId) {
                if (newBlob) {
                  const existingNewBlobRefCount = Number.isFinite(newBlob.refCount)
                    ? Math.max(1, newBlob.refCount)
                    : 1;
                  blobStore.put({ ...newBlob, refCount: existingNewBlobRefCount + 1 });
                } else {
                  const createdBlob: PersistedAudioBlobRecord = {
                    blobId,
                    sha256,
                    fileName: params.file.name,
                    mimeType: params.file.type || 'audio/wav',
                    sizeBytes: params.file.size,
                    refCount: 1,
                    createdAtMs: nowMs,
                    blob: params.file,
                  };
                  blobStore.put(createdBlob);
                }
                const oldBlobRefCount = Number.isFinite(oldBlob.refCount)
                  ? Math.max(1, oldBlob.refCount)
                  : 1;
                if (oldBlobRefCount <= 1) blobStore.delete(existing.audioBlobId);
                else blobStore.put({ ...oldBlob, refCount: oldBlobRefCount - 1 });
              }

              updated = {
                ...existing,
                ...(params.name ? { name: params.name.trim() } : {}),
                sourceFileName: params.file.name,
                sourceFileType: normalizedContainer,
                sourceFileSizeBytes: params.file.size,
                sourceSha256: sha256,
                sourceIntegrityState: 'VERIFIED',
                audioBlobId: blobId,
                durationSec,
                sampleRate,
                waveformPreviewPeaks: params.waveformPreviewPeaks,
                tracks: structuredClone(params.tracks),
                tokens: structuredClone(params.tokens),
                recommendations: structuredClone(params.recommendations),
                wordDeletionDecisions: [],
                projectPreferences: {
                  ...(existing.projectPreferences ?? {}),
                  selectedTrackId: params.tracks[0]?.id ?? null,
                  markers: [],
                },
                trackCount: params.tracks.length,
                wordCount: params.tokens.length,
                pendingSuggestionCount: params.recommendations.filter((item) => item.status === 'Pending').length,
                status: deriveProjectStatus({
                  wordCount: params.tokens.length,
                  recommendations: params.recommendations,
                }),
                editRevision: nextRevision,
                latestEditTransactionId: transactionId,
                latestJournalSequence: nextRevision,
                updatedAtMs: nowMs,
              };
              projectStore.put(updated);
              journalStore.put(structuredClone(journalEntry));
              commitStore.put(structuredClone(operation));

              // Source-bound undo, checkpoint and restore snapshots cannot be replayed
              // against a different audio asset. Invalidate them in the same transaction.
              tx.objectStore(STORE_PROJECT_HISTORY).delete(params.projectId);
              tx.objectStore(STORE_EDIT_CHECKPOINTS).delete(params.projectId);
              const projectCheckpointsReq = tx.objectStore(STORE_PROJECT_CHECKPOINTS).getAll();
              projectCheckpointsReq.onsuccess = () => {
                for (const checkpoint of projectCheckpointsReq.result as ProjectCheckpointRecord[]) {
                  if (checkpoint.projectId === params.projectId) {
                    tx.objectStore(STORE_PROJECT_CHECKPOINTS).delete(checkpoint.checkpointId);
                  }
                }
              };
              const restoreCandidatesReq = tx.objectStore(STORE_RESTORE_CANDIDATES).getAll();
              restoreCandidatesReq.onsuccess = () => {
                for (const candidate of restoreCandidatesReq.result as RestoreCandidateRecord[]) {
                  if (
                    candidate.originalProjectId === params.projectId ||
                    candidate.targetProjectId === params.projectId ||
                    candidate.promotedProjectId === params.projectId
                  ) {
                    tx.objectStore(STORE_RESTORE_CANDIDATES).delete(candidate.candidateId);
                  }
                }
              };
            };

            oldBlobReq.onsuccess = () => {
              oldBlob = oldBlobReq.result as PersistedAudioBlobRecord | undefined;
              oldReady = true;
              finalizeReplacement();
            };
            newBlobReq.onsuccess = () => {
              newBlob = newBlobReq.result as PersistedAudioBlobRecord | undefined;
              newReady = true;
              finalizeReplacement();
            };
            oldBlobReq.onerror = () => reject(oldBlobReq.error ?? new Error('Failed to read current audio blob.'));
            newBlobReq.onerror = () => reject(newBlobReq.error ?? new Error('Failed to read replacement audio blob.'));
          };
          projectReq.onerror = () => reject(projectReq.error ?? new Error('Failed to read project metadata.'));
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('Source replacement transaction failed.'));
          tx.onabort = () => reject(tx.error ?? new Error('Source replacement transaction aborted.'));
        });

        if (!updated) {
          throw new ProjectStoreError(
            'PROJECT_CORRUPTED',
            'Source replacement completed without a verified project record.',
            'جایگزینی فایل منبع بدون رکورد تأییدشده پایان یافت.',
          );
        }
        const verified = await this.getProjectWithAudio(params.projectId);
        if (
          verified.record.sourceSha256 !== sha256 ||
          verified.record.sourceFileName !== params.file.name ||
          verified.audioFile.size !== params.file.size
        ) {
          throw new ProjectStoreError(
            'PROJECT_CORRUPTED',
            'Replacement source failed post-commit verification.',
            'راستی‌آزمایی فایل منبع پس از ذخیره ناموفق بود.',
          );
        }
        return updated;
      }

      const existing = this.memProjects.get(params.projectId);
      if (!existing) {
        throw new ProjectStoreError('PROJECT_NOT_FOUND', 'Project not found.', 'پروژه پیدا نشد.');
      }
      const previousRevision = existing.editRevision ?? 0;
      if (previousRevision !== params.expectedRevision) {
        throw new ProjectStoreError(
          'STALE_REVISION',
          'Project revision changed before source replacement.',
          'نسخه پروژه پیش از جایگزینی فایل صوتی تغییر کرده است.',
        );
      }
      const oldBlob = this.memBlobs.get(existing.audioBlobId);
      if (!oldBlob) {
        throw new ProjectStoreError(
          'AUDIO_BLOB_MISSING',
          'The existing source audio blob is missing.',
          'فایل صوتی فعلی پیدا نشد.',
        );
      }
      if (existing.audioBlobId !== blobId) {
        const nextBlob = this.memBlobs.get(blobId);
        this.memBlobs.set(blobId, nextBlob
          ? { ...nextBlob, refCount: (Number.isFinite(nextBlob.refCount) ? Math.max(1, nextBlob.refCount) : 1) + 1 }
          : {
              blobId,
              sha256,
              fileName: params.file.name,
              mimeType: params.file.type || 'audio/wav',
              sizeBytes: params.file.size,
              refCount: 1,
              createdAtMs: nowMs,
              blob: params.file,
            });
        const oldBlobRefCount = Number.isFinite(oldBlob.refCount)
          ? Math.max(1, oldBlob.refCount)
          : 1;
        if (oldBlobRefCount <= 1) this.memBlobs.delete(existing.audioBlobId);
        else this.memBlobs.set(existing.audioBlobId, { ...oldBlob, refCount: oldBlobRefCount - 1 });
      }

      const nextRevision = previousRevision + 1;
      const transactionId = `source_replace_${params.projectId}_${nextRevision}_${sha256.slice(0, 16)}`;
      const entry: DurableEditJournalEntry = {
        schemaVersion: '1.0.0',
        transactionId,
        projectId: params.projectId,
        sourceAssetId: blobId,
        sourceAudioHash: sha256,
        operationType: 'SOURCE_REPLACE',
        decisionId: null,
        tokenIds: [],
        previousRevision,
        newRevision: nextRevision,
        snapshotId: null,
        snapshotDigest: null,
        payloadDigest: sha256,
        createdAtMs: nowMs,
        provenance: 'USER',
        validationStatus: 'VALID',
        commitId: transactionId,
        projectSequence: nextRevision,
        operationState: 'COMMITTED',
        parentOperationId: existing.latestEditTransactionId ?? null,
        completedAtMs: nowMs,
      };
      const updated: PersistedProjectRecord = {
        ...existing,
        ...(params.name ? { name: params.name.trim() } : {}),
        sourceFileName: params.file.name,
        sourceFileType: normalizedContainer,
        sourceFileSizeBytes: params.file.size,
        sourceSha256: sha256,
        sourceIntegrityState: 'VERIFIED',
        audioBlobId: blobId,
        durationSec,
        sampleRate,
        waveformPreviewPeaks: params.waveformPreviewPeaks,
        tracks: structuredClone(params.tracks),
        tokens: structuredClone(params.tokens),
        recommendations: structuredClone(params.recommendations),
        wordDeletionDecisions: [],
        projectPreferences: {
          ...(existing.projectPreferences ?? {}),
          selectedTrackId: params.tracks[0]?.id ?? null,
          markers: [],
        },
        trackCount: params.tracks.length,
        wordCount: params.tokens.length,
        pendingSuggestionCount: params.recommendations.filter((item) => item.status === 'Pending').length,
        status: deriveProjectStatus({ wordCount: params.tokens.length, recommendations: params.recommendations }),
        editRevision: nextRevision,
        latestEditTransactionId: transactionId,
        latestJournalSequence: nextRevision,
        updatedAtMs: nowMs,
      };
      this.memProjects.set(params.projectId, updated);
      this.memCheckpoints.delete(params.projectId);
      this.memJournal.set(transactionId, {
        ...entry,
        integrityDigest: buildDurableJournalIntegrityDigest(entry),
      });
      return updated;
    } catch (err) {
      throw classifyStorageError(err);
    }
  }

  public async saveProjectEdits(
    projectId: string,
    patch: {
      name?: string;
      tracks: Track[];
      tokens: PersianWordToken[];
      recommendations: SmartRecommendation[];
      durationSec?: number;
      hasExported?: boolean;
      projectPreferences?: ProjectPreferencesRecord;
      wordDeletionDecisions?: PersistedProjectRecord['wordDeletionDecisions'];
      transcriptLineage?: PersistedProjectRecord['transcriptLineage'];
      expectedRevision?: number;
    },
  ): Promise<PersistedProjectRecord | null> {
    try {
      const db = await this.openDb();
      const nowMs = Date.now();

      if (db) {
        return await new Promise<PersistedProjectRecord | null>((resolve, reject) => {
          const tx = db.transaction(STORE_PROJECTS, 'readwrite');
          const store = tx.objectStore(STORE_PROJECTS);
          const getReq = store.get(projectId);
          let updated: PersistedProjectRecord | null = null;
          getReq.onsuccess = () => {
            const existing = getReq.result;
            if (!isPersistedProjectRecordValid(existing)) {
              resolve(null);
              return;
            }
            if (
              patch.expectedRevision !== undefined &&
              (existing.editRevision ?? 0) !== patch.expectedRevision
            ) {
              reject(new ProjectStoreError(
                'STALE_REVISION',
                'The project revision changed before this update could be saved.',
                'نسخهٔ پروژه در حین ذخیره تغییر کرده است.',
              ));
              return;
            }
            updated = {
              ...existing,
              name: patch.name ? patch.name.trim() : existing.name,
              tracks: structuredClone(patch.tracks),
              tokens: structuredClone(patch.tokens),
              recommendations: structuredClone(patch.recommendations),
              trackCount: patch.tracks.length,
              wordCount: patch.tokens.length,
              pendingSuggestionCount: patch.recommendations.filter((r) => r.status === 'Pending')
                .length,
              durationSec:
                patch.durationSec !== undefined && Number.isFinite(patch.durationSec)
                  ? patch.durationSec
                  : existing.durationSec,
              status: deriveProjectStatus({
                wordCount: patch.tokens.length,
                recommendations: patch.recommendations,
                hasExported: patch.hasExported || existing.status === 'completed',
              }),
              updatedAtMs: nowMs,
              projectPreferences: patch.projectPreferences
                ? structuredClone(patch.projectPreferences)
                : existing.projectPreferences,
              wordDeletionDecisions: patch.wordDeletionDecisions
                ? structuredClone(patch.wordDeletionDecisions)
                : existing.wordDeletionDecisions,
              transcriptLineage: patch.transcriptLineage
                ? structuredClone(patch.transcriptLineage)
                : existing.transcriptLineage,
            };
            store.put(updated);
          };
          getReq.onerror = () => reject(getReq.error);
          tx.oncomplete = () => resolve(updated);
          tx.onerror = () => reject(tx.error ?? new Error('Failed to save project edits'));
        });
      }

      const existing = this.memProjects.get(projectId);
      if (!existing) return null;
      if (
        patch.expectedRevision !== undefined &&
        (existing.editRevision ?? 0) !== patch.expectedRevision
      ) {
        throw new ProjectStoreError(
          'STALE_REVISION',
          'The project revision changed before this update could be saved.',
          'نسخهٔ پروژه در حین ذخیره تغییر کرده است.',
        );
      }
      const updated: PersistedProjectRecord = {
        ...existing,
        name: patch.name ? patch.name.trim() : existing.name,
        tracks: structuredClone(patch.tracks),
        tokens: structuredClone(patch.tokens),
        recommendations: structuredClone(patch.recommendations),
        trackCount: patch.tracks.length,
        wordCount: patch.tokens.length,
        pendingSuggestionCount: patch.recommendations.filter((r) => r.status === 'Pending').length,
        durationSec:
          patch.durationSec !== undefined && Number.isFinite(patch.durationSec)
            ? patch.durationSec
            : existing.durationSec,
        status: deriveProjectStatus({
          wordCount: patch.tokens.length,
          recommendations: patch.recommendations,
          hasExported: patch.hasExported || existing.status === 'completed',
        }),
        updatedAtMs: nowMs,
        projectPreferences: patch.projectPreferences
          ? structuredClone(patch.projectPreferences)
          : existing.projectPreferences,
        wordDeletionDecisions: patch.wordDeletionDecisions
          ? structuredClone(patch.wordDeletionDecisions)
          : existing.wordDeletionDecisions,
        transcriptLineage: patch.transcriptLineage
          ? structuredClone(patch.transcriptLineage)
          : existing.transcriptLineage,
      };
      this.memProjects.set(projectId, updated);
      return updated;
    } catch (err) {
      throw classifyStorageError(err);
    }
  }

  private async touchLastOpened(projectId: string): Promise<void> {
    const db = await this.openDb();
    const nowMs = Date.now();
    if (db) {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_PROJECTS, 'readwrite');
        const store = tx.objectStore(STORE_PROJECTS);
        const getReq = store.get(projectId);
        getReq.onsuccess = () => {
          const existing = getReq.result;
          if (isPersistedProjectRecordValid(existing)) {
            store.put({ ...existing, lastOpenedAtMs: nowMs });
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } else {
      const existing = this.memProjects.get(projectId);
      if (existing) {
        this.memProjects.set(projectId, { ...existing, lastOpenedAtMs: nowMs });
      }
    }
  }

  public async renameProject(projectId: string, nextName: string): Promise<PersistedProjectSummary> {
    const check = validateProjectName(nextName);
    if (!check.valid) {
      throw new ProjectStoreError(
        'VALIDATION_ERROR',
        check.errorEn ?? 'Invalid name',
        check.errorFa ?? 'نام پروژه نامعتبر است.',
      );
    }
    try {
      const db = await this.openDb();
      const nowMs = Date.now();
      if (db) {
        return await new Promise<PersistedProjectSummary>((resolve, reject) => {
          const tx = db.transaction(STORE_PROJECTS, 'readwrite');
          const store = tx.objectStore(STORE_PROJECTS);
          const getReq = store.get(projectId);
          let updated: PersistedProjectRecord | null = null;
          getReq.onsuccess = () => {
            const existing = getReq.result;
            if (!isPersistedProjectRecordValid(existing)) {
              reject(
                new ProjectStoreError(
                  'PROJECT_NOT_FOUND',
                  'Project not found',
                  'پروژه پیدا نشد.',
                ),
              );
              return;
            }
            updated = { ...existing, name: check.trimmed, updatedAtMs: nowMs };
            store.put(updated);
          };
          tx.oncomplete = () => {
            if (updated) resolve(toSummary(updated));
          };
          tx.onerror = () => reject(tx.error);
        });
      }
      const existing = this.memProjects.get(projectId);
      if (!existing) {
        throw new ProjectStoreError('PROJECT_NOT_FOUND', 'Project not found', 'پروژه پیدا نشد.');
      }
      const updated = { ...existing, name: check.trimmed, updatedAtMs: nowMs };
      this.memProjects.set(projectId, updated);
      return toSummary(updated);
    } catch (err) {
      throw classifyStorageError(err);
    }
  }

  public async duplicateProject(
    projectId: string,
    locale: 'fa' | 'en' = 'fa',
  ): Promise<PersistedProjectSummary> {
    try {
      const db = await this.openDb();
      const newId = createProjectId();
      const nowMs = Date.now();

      if (db) {
        return await new Promise<PersistedProjectSummary>((resolve, reject) => {
          const tx = db.transaction([STORE_PROJECTS, STORE_AUDIO_BLOBS], 'readwrite');
          const projStore = tx.objectStore(STORE_PROJECTS);
          const blobStore = tx.objectStore(STORE_AUDIO_BLOBS);
          let duplicated: PersistedProjectRecord | null = null;

          const getReq = projStore.get(projectId);
          getReq.onsuccess = () => {
            const source = getReq.result;
            if (!isPersistedProjectRecordValid(source)) {
              reject(
                new ProjectStoreError(
                  'PROJECT_NOT_FOUND',
                  'Source project not found',
                  'پروژه مبدا برای کپی پیدا نشد.',
                ),
              );
              return;
            }
            duplicated = buildDuplicatedProjectRecord(source, newId, nowMs, locale);
            const blobReq = blobStore.get(source.audioBlobId);
            blobReq.onsuccess = () => {
              const blobRec = blobReq.result as PersistedAudioBlobRecord | undefined;
              if (blobRec) {
                blobStore.put({ ...blobRec, refCount: (blobRec.refCount || 1) + 1 });
              }
              projStore.put(duplicated);
            };
          };
          tx.oncomplete = () => {
            if (duplicated) resolve(toSummary(duplicated));
          };
          tx.onerror = () => reject(tx.error);
        });
      }

      const source = this.memProjects.get(projectId);
      if (!source) {
        throw new ProjectStoreError('PROJECT_NOT_FOUND', 'Project not found', 'پروژه پیدا نشد.');
      }
      const duplicated = buildDuplicatedProjectRecord(source, newId, nowMs, locale);
      const blobRec = this.memBlobs.get(source.audioBlobId);
      if (blobRec) {
        this.memBlobs.set(source.audioBlobId, { ...blobRec, refCount: blobRec.refCount + 1 });
      }
      this.memProjects.set(newId, duplicated);
      return toSummary(duplicated);
    } catch (err) {
      throw classifyStorageError(err);
    }
  }

  /**
   * AC-09-004: cascade delete via ProjectDeletionCoordinator state machine.
   * Purges journal/checkpoints/history/restore/recovery + OPFS assets; shared blobs respect refCount.
   */
  public async deleteProject(projectId: string): Promise<{ deletedBlob: boolean }> {
    try {
      const { ProjectDeletionCoordinator, PROJECT_CASCADE_STORES } = await import(
        './ProjectDeletionCoordinator'
      );

      const deleteIdbByProject = async (db: IDBDatabase): Promise<void> => {
        const storeNames = [
          STORE_EDIT_JOURNAL,
          STORE_EDIT_CHECKPOINTS,
          STORE_COMMIT_OPERATIONS,
          STORE_PROJECT_CHECKPOINTS,
          STORE_RECOVERY_OUTCOMES,
          STORE_PROJECT_HISTORY,
          STORE_RESTORE_CANDIDATES,
        ];
        const tx = db.transaction(storeNames, 'readwrite');
        await Promise.all(
          storeNames.map(
            (name) =>
              new Promise<void>((resolve, reject) => {
                const store = tx.objectStore(name);
                const req = store.getAll();
                req.onsuccess = () => {
                  const rows = (req.result ?? []) as Array<Record<string, unknown>>;
                  for (const row of rows) {
                    const matches =
                      row.projectId === projectId ||
                      (typeof row.transactionId === 'string' &&
                        String(row.projectId ?? '') === projectId);
                    if (!matches && row.projectId !== projectId) {
                      // commitOperations / journal keyed differently — match projectId field
                      if (row.projectId !== projectId) continue;
                    }
                    if (row.projectId !== projectId) continue;
                    const key =
                      (row.transactionId as string | undefined) ??
                      (row.checkpointId as string | undefined) ??
                      (row.operationId as string | undefined) ??
                      (row.attemptId as string | undefined) ??
                      (row.candidateId as string | undefined) ??
                      (row.projectId as string | undefined);
                    if (key != null) store.delete(key);
                  }
                  resolve();
                };
                req.onerror = () => reject(req.error);
              }),
          ),
        );
        await new Promise<void>((resolve, reject) => {
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      };

      let deletedBlob = false;
      const db = await this.openDb();

      const coord = new ProjectDeletionCoordinator({
        loadProject: async (id) => {
          if (db) {
            const tx = db.transaction(STORE_PROJECTS, 'readonly');
            const rec = (await this.idbReq(tx.objectStore(STORE_PROJECTS).get(id))) as
              | PersistedProjectRecord
              | undefined;
            return rec ? { audioBlobId: rec.audioBlobId } : null;
          }
          const mem = this.memProjects.get(id);
          return mem ? { audioBlobId: mem.audioBlobId } : null;
        },
        tombstoneProject: async () => {
          /* soft marker: deletion state held by coordinator */
        },
        deleteStoreRecordsForProject: async (id) => {
          if (db) {
            await deleteIdbByProject(db);
          }
          for (const [k, entry] of [...this.memJournal.entries()]) {
            if (entry.projectId === id) this.memJournal.delete(k);
          }
          this.memCheckpoints.delete(id);
          return [...PROJECT_CASCADE_STORES];
        },
        planBlobDelete: async (audioBlobId) => {
          if (db) {
            const tx = db.transaction(STORE_AUDIO_BLOBS, 'readwrite');
            const store = tx.objectStore(STORE_AUDIO_BLOBS);
            const blobRec = (await this.idbReq(store.get(audioBlobId))) as
              | PersistedAudioBlobRecord
              | undefined;
            if (!blobRec) {
              await new Promise<void>((r, j) => {
                tx.oncomplete = () => r();
                tx.onerror = () => j(tx.error);
              });
              return { deletedBlob: false };
            }
            const plan = planBlobRefCountOnDelete(blobRec.refCount);
            if (plan.shouldDeleteBlob) {
              store.delete(audioBlobId);
              deletedBlob = true;
            } else {
              store.put({ ...blobRec, refCount: plan.nextRefCount });
            }
            await new Promise<void>((r, j) => {
              tx.oncomplete = () => r();
              tx.onerror = () => j(tx.error);
            });
            return { deletedBlob };
          }
          const blobRec = this.memBlobs.get(audioBlobId);
          if (!blobRec) return { deletedBlob: false };
          const plan = planBlobRefCountOnDelete(blobRec.refCount);
          if (plan.shouldDeleteBlob) {
            this.memBlobs.delete(audioBlobId);
            deletedBlob = true;
          } else {
            this.memBlobs.set(audioBlobId, { ...blobRec, refCount: plan.nextRefCount });
          }
          return { deletedBlob };
        },
        purgeOpfsAssets: async (id) => {
          // Best-effort OPFS project asset purge; typed failure is retryable.
          const root = await (navigator.storage?.getDirectory?.() ?? Promise.resolve(null));
          if (!root) {
            // Memory-only / no OPFS — treat as success (nothing to purge).
            return;
          }
          try {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const dir = root as any;
            if (typeof dir.removeEntry === 'function') {
              await dir.removeEntry(`project_${id}`, { recursive: true }).catch(() => undefined);
            }
          } catch (err) {
            throw Object.assign(new Error('OPFS_UNAVAILABLE'), { cause: err });
          }
        },
        removeProjectRecord: async (id) => {
          if (db) {
            const tx = db.transaction(STORE_PROJECTS, 'readwrite');
            tx.objectStore(STORE_PROJECTS).delete(id);
            await new Promise<void>((r, j) => {
              tx.oncomplete = () => r();
              tx.onerror = () => j(tx.error);
            });
          }
          this.memProjects.delete(id);
        },
      });

      const snap = await coord.deleteProject(projectId);
      if (snap.phase !== 'DELETED') {
        throw new ProjectStoreError(
          'UNKNOWN_ERROR',
          `Project deletion incomplete (${snap.phase})`,
          'حذف پروژه کامل نشد.',
        );
      }
      return { deletedBlob: snap.blobDeleted || deletedBlob };
    } catch (err) {
      throw classifyStorageError(err);
    }
  }

  public async getBlobRefCount(audioBlobId: string): Promise<number> {
    try {
      const db = await this.openDb();
      if (db) {
        const tx = db.transaction(STORE_AUDIO_BLOBS, 'readonly');
        const rec = (await this.idbReq(tx.objectStore(STORE_AUDIO_BLOBS).get(audioBlobId))) as
          | PersistedAudioBlobRecord
          | undefined;
        return rec?.refCount ?? 1;
      }
      return this.memBlobs.get(audioBlobId)?.refCount ?? 1;
    } catch {
      return 1;
    }
  }

  public async getStorageEstimate(): Promise<StorageUsageEstimate> {
    let usageBytes: number | null = null;
    let quotaBytes: number | null = null;
    let supported = false;

    try {
      if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
        const est = await navigator.storage.estimate();
        supported = true;
        usageBytes = typeof est.usage === 'number' ? est.usage : null;
        quotaBytes = typeof est.quota === 'number' ? est.quota : null;
      }
    } catch {
      // StorageManager estimate unavailable
    }

    let projectCount = 0;
    let audioBlobCount = 0;
    let totalAudioBytes = 0;

    try {
      const db = await this.openDb();
      if (db) {
        const tx = db.transaction([STORE_PROJECTS, STORE_AUDIO_BLOBS], 'readonly');
        const projs = await this.idbReq(tx.objectStore(STORE_PROJECTS).getAll());
        const blobs = (await this.idbReq(
          tx.objectStore(STORE_AUDIO_BLOBS).getAll(),
        )) as PersistedAudioBlobRecord[];
        projectCount = projs.length;
        audioBlobCount = blobs.length;
        totalAudioBytes = blobs.reduce((acc, b) => acc + (b.sizeBytes || 0), 0);
      } else {
        projectCount = this.memProjects.size;
        audioBlobCount = this.memBlobs.size;
        totalAudioBytes = Array.from(this.memBlobs.values()).reduce(
          (acc, b) => acc + b.sizeBytes,
          0,
        );
      }
    } catch {
      // ignore
    }

    return {
      supported,
      usageBytes,
      quotaBytes,
      projectCount,
      audioBlobCount,
      totalAudioBytes,
    };
  }
}

export const projectLibraryStore = new ProjectLibraryRepository();

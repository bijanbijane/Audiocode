/**
 * HAMTA — Benchmark Workspace Persistence Adapter (IndexedDB + localStorage + In-Memory Store)
 *
 * Persists WAV PCM buffers, speaker/session/license/split metadata, Human Gold annotations,
 * immutable Gold version history, dataset snapshots, and benchmark run history reliably
 * across browser reloads while gracefully falling back in Node.js/test environments.
 */

import type { SerializedBenchmarkWorkspaceState } from './HamtaBenchmarkSuite';

const DB_NAME = 'avapardaz-hamta-benchmark-v1';
const DB_VERSION = 1;
const STORE_NAME = 'workspace';
const WORKSPACE_KEY = 'default';
const LOCAL_STORAGE_KEY = 'avapardaz.hamta.benchmark.workspace.v2';

export interface BenchmarkStorageBackend {
  save(state: SerializedBenchmarkWorkspaceState): Promise<void>;
  load(): Promise<SerializedBenchmarkWorkspaceState | null>;
  clear(): Promise<void>;
}

function openIndexedDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('INDEXEDDB_OPEN_FAILED'));
  });
}

export class BrowserBenchmarkPersistence implements BenchmarkStorageBackend {
  public async save(state: SerializedBenchmarkWorkspaceState): Promise<void> {
    if (typeof window !== 'undefined' && 'indexedDB' in window) {
      try {
        const db = await openIndexedDb();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).put(state, WORKSPACE_KEY);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('INDEXEDDB_PUT_FAILED'));
        });
        db.close();
        return;
      } catch {
        // Fall through to localStorage
      }
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
    }
  }

  public async load(): Promise<SerializedBenchmarkWorkspaceState | null> {
    if (typeof window !== 'undefined' && 'indexedDB' in window) {
      try {
        const db = await openIndexedDb();
        const result = await new Promise<SerializedBenchmarkWorkspaceState | null>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const req = tx.objectStore(STORE_NAME).get(WORKSPACE_KEY);
          req.onsuccess = () =>
            resolve((req.result as SerializedBenchmarkWorkspaceState | undefined) ?? null);
          req.onerror = () => reject(req.error ?? new Error('INDEXEDDB_GET_FAILED'));
        });
        db.close();
        if (result && result.schemaVersion === 2) {
          return result;
        }
      } catch {
        // Fall through to localStorage
      }
    }
    if (typeof localStorage !== 'undefined') {
      try {
        const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as SerializedBenchmarkWorkspaceState;
        return parsed && parsed.schemaVersion === 2 ? parsed : null;
      } catch {
        return null;
      }
    }
    return null;
  }

  public async clear(): Promise<void> {
    if (typeof window !== 'undefined' && 'indexedDB' in window) {
      try {
        const db = await openIndexedDb();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).delete(WORKSPACE_KEY);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('INDEXEDDB_DELETE_FAILED'));
        });
        db.close();
      } catch {
        // Ignore cleanup failures
      }
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(LOCAL_STORAGE_KEY);
    }
  }
}

export class InMemoryBenchmarkPersistence implements BenchmarkStorageBackend {
  private snapshotJson: string | null = null;

  public async save(state: SerializedBenchmarkWorkspaceState): Promise<void> {
    this.snapshotJson = JSON.stringify(state);
  }

  public async load(): Promise<SerializedBenchmarkWorkspaceState | null> {
    if (!this.snapshotJson) return null;
    return JSON.parse(this.snapshotJson) as SerializedBenchmarkWorkspaceState;
  }

  public async clear(): Promise<void> {
    this.snapshotJson = null;
  }
}

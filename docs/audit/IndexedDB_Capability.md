# IndexedDB Capability (AC-02-012)

**Status: CLOSED**

Project persistence uses IndexedDB via `src/projects/projectLibraryStore.ts` (Projects Hub, autosave, history, audio blobs).

Any older inventory claiming IndexedDB is “absent” is incorrect for Studio. Session locks also have an IndexedDB lease fallback (`src/runtime/CrashRecoveryAndSessionLock.ts`).

| Capability | Present? | Owner |
|---|---|---|
| Project library | Yes | `projectLibraryStore` |
| Autosave edits | Yes | App wiring → `projectLibraryStore.saveProjectEdits` |
| Exclusive edit lease | Yes (Web Locks + IndexedDB fallback) | `CrashRecoveryAndSessionLock` |

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ShahabBrowserModelBootstrap,
  createInitialShahabBrowserPrepSnapshot,
  isShahabBrowserPrepRunnable,
} from './ShahabBrowserModelBootstrap.ts';
import type { LocalModelLifecycleManager, LocalModelLifecycleSnapshot } from './LocalModelLifecycleManager.ts';
import type { BrowserPersianModelInstallResult } from './BrowserPersianModelInstaller.ts';

function emptySnapshot(
  overrides: Partial<LocalModelLifecycleSnapshot> = {},
): LocalModelLifecycleSnapshot {
  return {
    state: 'MODEL_NOT_INSTALLED',
    initialized: true,
    runtimeReady: false,
    storageBackend: 'MEMORY_TEST',
    activeModel: null,
    previousVerifiedModel: null,
    partialDownload: null,
    downloadProgressPct: null,
    lastError: null,
    lastErrorCode: null,
    ...overrides,
  };
}

function mockManager(
  initial: LocalModelLifecycleSnapshot = emptySnapshot(),
): LocalModelLifecycleManager & { __setSnap: (s: LocalModelLifecycleSnapshot) => void } {
  let snap = initial;
  return {
    getSnapshot: () => snap,
    initialize: async () => {
      snap = { ...snap, initialized: true };
    },
    __setSnap: (s: LocalModelLifecycleSnapshot) => {
      snap = s;
    },
  } as never;
}

test('createInitialShahabBrowserPrepSnapshot starts in CHECKING', () => {
  const snap = createInitialShahabBrowserPrepSnapshot();
  assert.equal(snap.state, 'CHECKING');
  assert.equal(isShahabBrowserPrepRunnable(snap.state), false);
});

test('isShahabBrowserPrepRunnable allows READY and DEGRADED only', () => {
  assert.equal(isShahabBrowserPrepRunnable('READY'), true);
  assert.equal(isShahabBrowserPrepRunnable('DEGRADED'), true);
  assert.equal(isShahabBrowserPrepRunnable('DOWNLOADING'), false);
  assert.equal(isShahabBrowserPrepRunnable('FAILED'), false);
  assert.equal(isShahabBrowserPrepRunnable('CHECKING'), false);
});

test('shell-load prep reports READY when OPFS already has verified active model', async () => {
  const snapshots: string[] = [];
  const manager = mockManager(
    emptySnapshot({
      state: 'MODEL_AVAILABLE',
      runtimeReady: true,
      activeModel: {
        modelId: 'shenava-roryh-int8',
        version: '1.0.0',
        generationId: 'g1',
        storageDirectory: 'models/g1',
        architecture: 'FASTCONFORMER_CTC',
        supportedRuntime: 'onnxruntime-web/wasm',
        supportedExecutionProviders: ['wasm'],
        fileName: 'model.int8.onnx',
        fileSizeBytes: 38_200_000,
        verifiedSha256Hex: 'a'.repeat(64),
        license: 'Apache-2.0',
        sourceOrigin: 'bundled',
        compatibilityMinAppVersion: '1.0.0',
        installedAtMs: 1,
      } as never,
    }),
  );

  const boot = new ShahabBrowserModelBootstrap({
    modelManager: manager,
    detectStorage: () => 'OPFS',
    requestPersist: async () => true,
    onSnapshot: (s) => snapshots.push(s.state),
    installFn: async () => {
      throw new Error('install must not run when model already present');
    },
  });

  await boot.startBackgroundPrep();
  assert.equal(boot.getSnapshot().state, 'READY');
  assert.equal(boot.getSnapshot().modelId, 'shenava-roryh-int8');
  assert.equal(isShahabBrowserPrepRunnable(boot.getSnapshot().state), true);
  assert.ok(snapshots.includes('CHECKING'));
  assert.ok(snapshots.includes('READY'));
});

test('persist denial with installed model yields DEGRADED not FAILED', async () => {
  const manager = mockManager(
    emptySnapshot({
      state: 'MODEL_AVAILABLE',
      runtimeReady: true,
      activeModel: {
        modelId: 'shenava-roryh-int8',
        version: '1.0.0',
        generationId: 'g1',
        storageDirectory: 'models/g1',
        architecture: 'FASTCONFORMER_CTC',
        supportedRuntime: 'onnxruntime-web/wasm',
        supportedExecutionProviders: ['wasm'],
        fileName: 'model.int8.onnx',
        fileSizeBytes: 1000,
        verifiedSha256Hex: 'b'.repeat(64),
        license: 'Apache-2.0',
        sourceOrigin: 'bundled',
        compatibilityMinAppVersion: '1.0.0',
        installedAtMs: 1,
      } as never,
    }),
  );

  const boot = new ShahabBrowserModelBootstrap({
    modelManager: manager,
    detectStorage: () => 'OPFS',
    requestPersist: async () => false,
    installFn: async () => {
      throw new Error('should not install');
    },
  });

  await boot.startBackgroundPrep();
  assert.equal(boot.getSnapshot().state, 'DEGRADED');
  assert.equal(boot.getSnapshot().persistGranted, false);
  assert.equal(boot.getSnapshot().persistDecision, 'denied');
  assert.equal(boot.getSnapshot().durabilityGuarantee, 'opfs_session_best_effort');
  assert.equal(boot.getSnapshot().opfsAvailable, true);
  assert.equal(boot.getSnapshot().errorCode, 'STORAGE_PERSISTENCE_NOT_GRANTED');
  assert.match(boot.getSnapshot().messageEn, /durability is not guaranteed/i);
  assert.doesNotMatch(boot.getSnapshot().messageEn, /OPFS (is )?(unavailable|failed)/i);
  assert.doesNotMatch(boot.getSnapshot().messageEn, /permanently protected|forever safe/i);
  assert.equal(isShahabBrowserPrepRunnable(boot.getSnapshot().state), true);
});

test('persist API unavailable with OPFS model yields DEGRADED + STORAGE_PERSIST_API_UNAVAILABLE', async () => {
  const manager = mockManager(
    emptySnapshot({
      state: 'MODEL_AVAILABLE',
      runtimeReady: true,
      activeModel: {
        modelId: 'shenava-roryh-int8',
        version: '1.0.0',
        generationId: 'g1',
        storageDirectory: 'models/g1',
        architecture: 'FASTCONFORMER_CTC',
        supportedRuntime: 'onnxruntime-web/wasm',
        supportedExecutionProviders: ['wasm'],
        fileName: 'model.int8.onnx',
        fileSizeBytes: 1000,
        verifiedSha256Hex: 'b'.repeat(64),
        license: 'Apache-2.0',
        sourceOrigin: 'bundled',
        compatibilityMinAppVersion: '1.0.0',
        installedAtMs: 1,
      } as never,
    }),
  );

  const boot = new ShahabBrowserModelBootstrap({
    modelManager: manager,
    detectStorage: () => 'OPFS',
    requestPersist: async () => ({
      decision: 'unavailable',
      apiAvailable: false,
      alreadyPersisted: null,
      persistGranted: false,
      durabilityGuarantee: 'opfs_session_best_effort',
      errorName: null,
      messageFa: 'API unavailable',
      messageEn: 'API unavailable',
    }),
    installFn: async () => {
      throw new Error('should not install');
    },
  });

  await boot.startBackgroundPrep();
  assert.equal(boot.getSnapshot().state, 'DEGRADED');
  assert.equal(boot.getSnapshot().persistDecision, 'unavailable');
  assert.equal(boot.getSnapshot().errorCode, 'STORAGE_PERSIST_API_UNAVAILABLE');
  assert.equal(isShahabBrowserPrepRunnable(boot.getSnapshot().state), true);
});

test('quota install failure maps to STORAGE_QUOTA_EXCEEDED without claiming OPFS unavailable', async () => {
  const manager = mockManager(emptySnapshot());
  const boot = new ShahabBrowserModelBootstrap({
    modelManager: manager,
    detectStorage: () => 'OPFS',
    requestPersist: async () => true,
    installFn: async () => ({
      ok: false,
      snapshot: manager.getSnapshot(),
      errorCode: 'MODEL_STORAGE_QUOTA_EXCEEDED',
      errorMessageFa: 'سهمیه حافظه پر است',
      errorMessageEn: 'storage quota exceeded',
    }),
  });

  await boot.startBackgroundPrep();
  assert.equal(boot.getSnapshot().state, 'FAILED');
  assert.equal(boot.getSnapshot().opfsAvailable, true);
  assert.equal(boot.getSnapshot().errorCode, 'STORAGE_QUOTA_EXCEEDED');
  assert.equal(boot.getSnapshot().persistGranted, true);
});

test('missing model starts background install and never claims READY on partial failure', async () => {
  const states: string[] = [];
  const manager = mockManager(emptySnapshot());

  const boot = new ShahabBrowserModelBootstrap({
    modelManager: manager,
    detectStorage: () => 'OPFS',
    requestPersist: async () => true,
    onSnapshot: (s) => states.push(s.state),
    installFn: async (opts) => {
      opts.onProgress?.(10, 'PREPARING');
      opts.onProgress?.(40, 'STREAMING_ONNX');
      opts.onProgress?.(90, 'VERIFYING_TOKENS');
      const fail: BrowserPersianModelInstallResult = {
        ok: false,
        snapshot: manager.getSnapshot(),
        errorCode: 'CHECKSUM_MISMATCH',
        errorMessageFa: 'عدم تطابق هش',
        errorMessageEn: 'checksum mismatch',
      };
      return fail;
    },
  });

  await boot.startBackgroundPrep();
  assert.equal(boot.getSnapshot().state, 'FAILED');
  assert.notEqual(boot.getSnapshot().state, 'READY');
  assert.ok(states.includes('DOWNLOADING') || states.includes('VERIFYING'));
  assert.ok(states.includes('FAILED'));
});

test('successful background install ends READY and is idempotent', async () => {
  const manager = mockManager(emptySnapshot({ initialized: false }));
  let installCalls = 0;

  const boot = new ShahabBrowserModelBootstrap({
    modelManager: manager,
    detectStorage: () => 'OPFS',
    requestPersist: async () => true,
    installFn: async (opts) => {
      installCalls += 1;
      opts.onProgress?.(50, 'STREAMING_ONNX');
      opts.onProgress?.(100, 'COMPLETED');
      const active = {
        modelId: 'shenava-roryh-int8',
        version: '1.0.0',
        generationId: 'g2',
        storageDirectory: 'models/g2',
        architecture: 'FASTCONFORMER_CTC',
        supportedRuntime: 'onnxruntime-web/wasm',
        supportedExecutionProviders: ['wasm'],
        fileName: 'model.int8.onnx',
        fileSizeBytes: 38_200_000,
        verifiedSha256Hex: 'c'.repeat(64),
        license: 'Apache-2.0',
        sourceOrigin: 'download',
        compatibilityMinAppVersion: '1.0.0',
        installedAtMs: 2,
      };
      manager.__setSnap(
        emptySnapshot({
          state: 'MODEL_AVAILABLE',
          runtimeReady: true,
          activeModel: active as never,
        }),
      );
      return {
        ok: true,
        modelId: 'shenava-roryh-int8',
        modelVersion: '1.0.0',
        tokenCount: 1024,
        snapshot: manager.getSnapshot(),
      };
    },
  });

  const p1 = boot.startBackgroundPrep();
  const p2 = boot.startBackgroundPrep();
  await Promise.all([p1, p2]);
  assert.equal(installCalls, 1);
  assert.equal(boot.getSnapshot().state, 'READY');
  assert.equal(boot.getSnapshot().modelId, 'shenava-roryh-int8');

  await boot.startBackgroundPrep();
  assert.equal(installCalls, 1, 'second prep after READY must not reinstall');
});

test('simulated page reload keeps DEGRADED+runnable without reinstall when OPFS model intact', async () => {
  const active = {
    modelId: 'shenava-roryh-int8',
    version: '1.0.0',
    generationId: 'g1',
    storageDirectory: 'models/g1',
    architecture: 'FASTCONFORMER_CTC',
    supportedRuntime: 'onnxruntime-web/wasm',
    supportedExecutionProviders: ['wasm'],
    fileName: 'model.int8.onnx',
    fileSizeBytes: 1000,
    verifiedSha256Hex: 'e'.repeat(64),
    license: 'Apache-2.0',
    sourceOrigin: 'bundled',
    compatibilityMinAppVersion: '1.0.0',
    installedAtMs: 1,
  } as never;
  const manager = mockManager(
    emptySnapshot({
      state: 'MODEL_AVAILABLE',
      runtimeReady: true,
      activeModel: active,
    }),
  );
  let installCalls = 0;
  const shared = {
    modelManager: manager,
    detectStorage: () => 'OPFS' as const,
    requestPersist: async () => false,
    installFn: async () => {
      installCalls += 1;
      throw new Error('must not reinstall on reload');
    },
  };

  const first = new ShahabBrowserModelBootstrap(shared);
  await first.startBackgroundPrep();
  assert.equal(first.getSnapshot().state, 'DEGRADED');
  assert.equal(first.getSnapshot().durabilityGuarantee, 'opfs_session_best_effort');

  // Simulate app restart: new bootstrap instance, same OPFS-backed manager snapshot.
  const second = new ShahabBrowserModelBootstrap(shared);
  await second.startBackgroundPrep();
  assert.equal(second.getSnapshot().state, 'DEGRADED');
  assert.equal(second.getSnapshot().opfsAvailable, true);
  assert.equal(second.getSnapshot().persistGranted, false);
  assert.equal(isShahabBrowserPrepRunnable(second.getSnapshot().state), true);
  assert.equal(installCalls, 0);
});

test('unsupported browser surfaces UNSUPPORTED_BROWSER without install', async () => {
  const manager = mockManager();
  const boot = new ShahabBrowserModelBootstrap({
    modelManager: manager,
    detectStorage: () => 'UNSUPPORTED',
    requestPersist: async () => false,
    installFn: async () => {
      throw new Error('no install');
    },
  });
  await boot.startBackgroundPrep();
  assert.equal(boot.getSnapshot().state, 'UNSUPPORTED_BROWSER');
});

test('integrity failure / partial download never reports READY before reinstall', async () => {
  const manager = mockManager(
    emptySnapshot({
      state: 'INTEGRITY_FAILURE',
      lastErrorCode: 'MODEL_CHECKSUM_MISMATCH',
      lastError: 'hash fail',
      partialDownload: {
        modelId: 'shenava-roryh-int8',
        version: '1.0.0',
        expectedByteLength: 38_200_000,
        expectedSha256Hex: 'd'.repeat(64),
        receivedBytes: 1000,
        supportsRangeResume: true,
        updatedAtMs: 1,
      },
    }),
  );

  let sawNotInstalled = false;
  const boot = new ShahabBrowserModelBootstrap({
    modelManager: manager,
    detectStorage: () => 'OPFS',
    requestPersist: async () => true,
    onSnapshot: (s) => {
      if (s.state === 'NOT_INSTALLED') sawNotInstalled = true;
      assert.notEqual(s.state, 'READY');
    },
    installFn: async () => ({
      ok: false,
      snapshot: manager.getSnapshot(),
      errorCode: 'ABORTED',
      errorMessageEn: 'stop',
    }),
  });

  await boot.startBackgroundPrep();
  assert.ok(sawNotInstalled);
  assert.equal(boot.getSnapshot().state, 'FAILED');
}
);

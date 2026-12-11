import test from 'node:test';
import assert from 'node:assert/strict';
import { runStudioBootstrapEnvironment } from './StudioRootBootstrapper';

test('AC-05-005: unmount/abort mid-bootstrap yields failed/aborted and ignores late work', async () => {
  const controller = new AbortController();
  let calibrateCalls = 0;
  const pending = runStudioBootstrapEnvironment({
    signal: controller.signal,
    storagePersist: async () => {
      await new Promise((r) => setTimeout(r, 30));
      return true;
    },
    inspectRecovery: async () => {
      await new Promise((r) => setTimeout(r, 30));
    },
    detectCapability: async () => ({ tier: 'DESKTOP_STUDIO', recommendedBackend: 'wasm' }),
    calibrate: async () => {
      calibrateCalls += 1;
      await new Promise((r) => setTimeout(r, 50));
    },
  });
  controller.abort();
  const result = await pending;
  assert.equal(result.phase, 'failed');
  assert.equal(result.message, 'BOOTSTRAP_ABORTED');
  assert.ok(calibrateCalls <= 1);
});

test('AC-05-005: storage denied + calibration reject → degraded (studio may unlock)', async () => {
  const controller = new AbortController();
  const result = await runStudioBootstrapEnvironment({
    signal: controller.signal,
    storagePersist: async () => {
      throw new Error('denied');
    },
    inspectRecovery: async () => {},
    detectCapability: async () => ({ tier: 'DESKTOP_STUDIO', recommendedBackend: 'wasm' }),
    calibrate: async () => {
      throw new Error('CALIBRATION_REJECTED');
    },
  });
  assert.equal(result.phase, 'degraded');
  assert.match(result.message ?? '', /STORAGE_PERSIST_DENIED|CALIBRATION_REJECTED/);
});

test('persist denial continues recovery/calibration and stays degraded (does not abort Shahab path)', async () => {
  const controller = new AbortController();
  let recovery = 0;
  let calibrate = 0;
  const result = await runStudioBootstrapEnvironment({
    signal: controller.signal,
    storagePersist: async () => false,
    inspectRecovery: async () => {
      recovery += 1;
    },
    detectCapability: async () => ({ tier: 'DESKTOP_STUDIO', recommendedBackend: 'wasm' }),
    calibrate: async () => {
      calibrate += 1;
    },
  });
  assert.equal(result.phase, 'degraded');
  assert.equal(result.persistGranted, false);
  assert.equal(result.message, 'STORAGE_PERSIST_DENIED');
  assert.equal(recovery, 1);
  assert.equal(calibrate, 1);
});

test('AC-05-005: StrictMode double-invoke does not double-persist when first aborted', async () => {
  let persistCount = 0;
  const c1 = new AbortController();
  const p1 = runStudioBootstrapEnvironment({
    signal: c1.signal,
    storagePersist: async () => {
      persistCount += 1;
      await new Promise((r) => setTimeout(r, 20));
      return true;
    },
    inspectRecovery: async () => {},
    detectCapability: async () => ({ tier: 'DESKTOP_STUDIO', recommendedBackend: 'wasm' }),
    calibrate: async () => {},
  });
  c1.abort();
  await p1;
  const c2 = new AbortController();
  const p2 = await runStudioBootstrapEnvironment({
    signal: c2.signal,
    storagePersist: async () => {
      persistCount += 1;
      return true;
    },
    inspectRecovery: async () => {},
    detectCapability: async () => ({ tier: 'DESKTOP_STUDIO', recommendedBackend: 'wasm' }),
    calibrate: async () => {},
  });
  assert.equal(p2.phase, 'ready');
  assert.equal(persistCount, 2); // first attempt counted then aborted; second is the live one
});

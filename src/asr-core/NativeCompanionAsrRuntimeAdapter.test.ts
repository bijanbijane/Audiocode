import test from 'node:test';
import assert from 'node:assert/strict';
import { NativeCompanionAsrRuntimeAdapter } from './NativeCompanionAsrRuntimeAdapter';
import type { LocalSherpaNeuralEngine } from './LocalSherpaNeuralEngine';
import type { NativeCompanionTransport } from './NativeCompanionTransport';

const RIZEH = 'Reza2kn/Shenava-Rizeh';
const KOOCHIK = 'Reza2kn/Shenava-Koochik-v1.0-sherpa-onnx';

function makeEngine(models: readonly { modelId: string; integrityVerified: boolean }[]) {
  return {
    getStatus: () => ({
      runtimeName: 'sherpa-onnx-cpu',
      binaryPath: '/test/sherpa-onnx-offline',
      libDir: '/test/lib',
      available: true,
      offlineOnlyEnforced: true,
      cpuThreads: 2,
      activeModelId: null,
      installedModels: models,
      processRssMb: 32,
    }),
  } as unknown as LocalSherpaNeuralEngine;
}

test('Native Companion is not the Persian v1 primary when only Koochik is installed', async () => {
  const adapter = new NativeCompanionAsrRuntimeAdapter({
    directNativeEngine: makeEngine([{ modelId: KOOCHIK, integrityVerified: true }]),
  });

  const capabilities = await adapter.probeCapabilities();
  assert.equal(capabilities.available, false);
  assert.match(capabilities.notes.join(' '), /Shenava-Rizeh/);
});

test('Native Companion becomes the Persian v1 primary only with verified Rizeh', async () => {
  const adapter = new NativeCompanionAsrRuntimeAdapter({
    directNativeEngine: makeEngine([
      { modelId: KOOCHIK, integrityVerified: true },
      { modelId: RIZEH, integrityVerified: true },
    ]),
  });

  const capabilities = await adapter.probeCapabilities();
  assert.equal(capabilities.available, true);
  assert.match(capabilities.notes.join(' '), /Shenava-Rizeh/);
});

test('Remote Companion readiness also requires the verified Rizeh model', async () => {
  const adapter = new NativeCompanionAsrRuntimeAdapter({
    companionClient: {
      getHealth: async () => ({
        serviceVersion: '1.0.0',
        runtime: {
          runtimeName: 'sherpa-onnx-cpu',
          binaryPath: '/test/sherpa-onnx-offline',
          available: true,
          installedModels: [{ modelId: KOOCHIK, integrityVerified: true }],
        },
      }),
    } as unknown as NativeCompanionTransport,
  });

  const capabilities = await adapter.probeCapabilities();
  assert.equal(capabilities.available, false);
  assert.match(capabilities.notes.join(' '), /Shenava-Rizeh/);
});

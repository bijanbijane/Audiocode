#!/usr/bin/env tsx
import { LocalSherpaNeuralEngine } from '../src/asr-core/LocalSherpaNeuralEngine';

async function main(): Promise<void> {
  const engine = new LocalSherpaNeuralEngine();
  const status = await engine.installShenavaRizehRuntime();
  const model = status.installedModels.find(
    (candidate) => candidate.modelId === 'Reza2kn/Shenava-Rizeh' && candidate.integrityVerified,
  );
  if (!status.binaryPath || !status.available || !model) {
    throw new Error('SHAHAB_RIZEH_RUNTIME_OR_MODEL_NOT_READY');
  }

  const sample = engine.getBundledSampleAudioPath();
  if (!sample || sample.modelId !== 'Reza2kn/Shenava-Rizeh') {
    throw new Error('SHAHAB_RIZEH_REAL_AUDIO_FIXTURE_MISSING');
  }

  process.stdout.write(JSON.stringify({
    status: 'verified',
    runtime: status.runtimeName,
    binaryAvailable: Boolean(status.binaryPath),
    modelId: model.modelId,
    modelBytes: model.diskSizeBytes,
    integrityVerified: model.integrityVerified,
    sampleAudioAvailable: true,
  }, null, 2) + '\n');
}

void main().catch((error: unknown) => {
  process.stderr.write((error instanceof Error ? error.message : String(error)) + '\n');
  process.exitCode = 1;
});

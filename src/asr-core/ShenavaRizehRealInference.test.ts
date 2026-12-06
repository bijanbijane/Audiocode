import assert from 'node:assert/strict';
import test from 'node:test';
import { LocalSherpaNeuralEngine } from './LocalSherpaNeuralEngine';
import { ShahabLocalAsrRuntime } from './ShahabModelManifest';

const REAL_INFERENCE_ENABLED = process.env.AVAPARDAZ_REQUIRE_REAL_SHAHAB_RIZEH === '1';

test(
  'SHAHAB executes real offline Shenava-Rizeh inference through ShahabLocalAsrRuntime',
  { skip: REAL_INFERENCE_ENABLED ? false : 'Set AVAPARDAZ_REQUIRE_REAL_SHAHAB_RIZEH=1 after provisioning the native runtime and pinned Rizeh model.' },
  async () => {
    const engine = new LocalSherpaNeuralEngine();
    const status = engine.getStatus();
    assert.ok(status.binaryPath, 'native Sherpa offline binary must be installed');
    assert.equal(status.available, true, 'runtime and at least one integrity-verified model must be available');

    const selected = engine.selectModel(undefined, 'fa');
    assert.equal(selected?.modelId, 'Reza2kn/Shenava-Rizeh');
    assert.equal(selected?.integrityVerified, true);

    const sample = engine.getBundledSampleAudioPath();
    assert.ok(sample, 'Rizeh archive must contain a real WAV fixture');
    assert.equal(sample.modelId, 'Reza2kn/Shenava-Rizeh');

    const runtime = new ShahabLocalAsrRuntime({ neuralEngine: engine });
    try {
      const result = await runtime.transcribe({
        sourceAudioId: 'ci-shahab-rizeh-real-inference',
        audioFilePath: sample.filePath,
        filename: sample.filename,
        languageHint: 'fa',
        maxChunkDurationSec: 25,
        overlapSec: 0,
        numThreads: 2,
      });

      assert.equal(result.metrics.upstreamModelId, 'Reza2kn/Shenava-Rizeh');
      assert.equal(result.metrics.runtime, 'sherpa-onnx-cpu');
      assert.equal(result.metrics.offlineVerified, true);
      assert.ok(result.metrics.durationSec > 0);
      assert.ok(result.metrics.processingTimeMs > 0);
      assert.ok(result.transcript.rawText.trim().length > 0, 'real model inference must return non-empty transcript text');

      if (result.transcript.timestampGranularity === 'SEGMENT' || result.transcript.timestampGranularity === 'NONE') {
        assert.deepEqual(result.transcript.tokens, [], 'segment/untimed inference must not fabricate word-level transcript tokens');
      } else {
        assert.ok(
          result.transcript.timestampGranularity === 'WORD' || result.transcript.timestampGranularity === 'TOKEN',
          'timestamp granularity must be explicit',
        );
        assert.ok(result.transcript.tokens.length > 0, 'word/token timing must include real timed tokens');
      }

      assert.equal(runtime.getRuntimeStatus().shahabLoaded, true);
    } finally {
      runtime.unload();
    }
  },
);

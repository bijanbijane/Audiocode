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

        const { sampleRate, totalSourceSamples, tokens } = result.transcript;
        assert.ok(Number.isInteger(sampleRate) && sampleRate > 0, 'timed transcript must declare a valid sample rate');
        assert.ok(Number.isInteger(totalSourceSamples) && totalSourceSamples > 0, 'timed transcript must declare its source sample count');

        let previousEndSample = 0;
        for (const [index, token] of tokens.entries()) {
          assert.equal(token.timestampGranularity, 'WORD', `token ${index} must carry native word granularity`);
          assert.ok(Number.isInteger(token.startSample), `token ${index} start must be an integer sample index`);
          assert.ok(Number.isInteger(token.endSample), `token ${index} end must be an integer sample index`);
          assert.ok(token.startSample >= previousEndSample, `token ${index} must not overlap or move backwards`);
          assert.ok(token.endSample > token.startSample, `token ${index} must have a positive acoustic span`);
          assert.ok(token.endSample <= totalSourceSamples, `token ${index} must remain inside the source audio`);
          assert.ok(Number.isFinite(token.startSec) && Number.isFinite(token.endSec), `token ${index} seconds must be finite`);
          assert.ok(
            Math.abs(token.startSec - token.startSample / sampleRate) <= 0.0001,
            `token ${index} start seconds must match its canonical sample index`,
          );
          assert.ok(
            Math.abs(token.endSec - token.endSample / sampleRate) <= 0.0001,
            `token ${index} end seconds must match its canonical sample index`,
          );
          previousEndSample = token.endSample;
        }
      }

      // Emit privacy-safe timing metadata so CI proves which granularity the real model returned.
      console.log('[SHAHAB_RIZEH_TIMING]', JSON.stringify({
        timestampGranularity: result.transcript.timestampGranularity,
        timedTokenCount: result.transcript.tokens.length,
        sampleRate: result.transcript.sampleRate,
        totalSourceSamples: result.transcript.totalSourceSamples,
        audioDurationSec: result.metrics.durationSec,
      }));

      assert.equal(runtime.getRuntimeStatus().shahabLoaded, true);
    } finally {
      runtime.unload();
    }
  },
);

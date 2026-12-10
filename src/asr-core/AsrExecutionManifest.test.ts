import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertManifestCompleteness,
  buildAsrExecutionManifest,
  parseAsrExecutionManifest,
  readManifestFromJobRecord,
  serializeAsrExecutionManifest,
} from './AsrExecutionManifest';

test('AC-07-007: missing fields become UNKNOWN; serialization round-trips', () => {
  const m = buildAsrExecutionManifest({
    audioSha256: 'abc',
    modelId: 'rizeh',
  });
  assert.equal(m.runtimeVersion, 'UNKNOWN');
  assert.equal(m.decoder, 'UNKNOWN');
  assert.equal(m.ffmpegVersion, 'UNKNOWN');
  assert.deepEqual(assertManifestCompleteness(m), []);
  const round = parseAsrExecutionManifest(JSON.parse(serializeAsrExecutionManifest(m)));
  assert.ok(round);
  assert.equal(round!.audioSha256, 'abc');
  assert.equal(round!.modelId, 'rizeh');
});

test('AC-07-007: legacy job without manifest remains readable (null)', () => {
  assert.equal(readManifestFromJobRecord({ resultText: 'hi' } as never), null);
  const withManifest = readManifestFromJobRecord({
    executionManifest: buildAsrExecutionManifest({ modelId: 'x', audioSha256: 'y' }),
  });
  assert.equal(withManifest?.modelId, 'x');
});

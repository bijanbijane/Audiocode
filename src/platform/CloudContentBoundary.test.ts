import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CloudContentEgressError,
  assertNoUserContentEgress,
  findForbiddenContentKeys,
  isR2OrS3UserAudioBinding,
} from './CloudContentBoundary';

test('AC-09-002 Path B: denylist blocks Audio/Transcript/Project/Path egress', () => {
  assert.deepEqual(findForbiddenContentKeys({ email: 'a@b.c', planTier: 'PRO' }), []);
  assert.ok(findForbiddenContentKeys({ transcriptText: 'سلام' }).includes('transcriptText'));
  assert.throws(
    () => assertNoUserContentEgress({ audioSamples: new Float32Array(4), projectSnapshot: {} }),
    (err: unknown) => err instanceof CloudContentEgressError,
  );
});

test('AC-09-002: no R2/S3 user audio binding in wrangler / cloudflare sources', () => {
  const wranglerCandidates = [
    'cloudflare/wrangler.toml',
    'wrangler.toml',
    'cloudflare/backend/wrangler.toml',
  ];
  for (const rel of wranglerCandidates) {
    const full = path.join(process.cwd(), rel);
    if (!fs.existsSync(full)) continue;
    const text = fs.readFileSync(full, 'utf8');
    assert.doesNotMatch(text, /\[\[r2_buckets\]\]/i);
    assert.doesNotMatch(text, /bucket_name\s*=\s*["'].*user.*audio/i);
  }
  assert.equal(isR2OrS3UserAudioBinding({ D1: {} }), false);
  assert.equal(isR2OrS3UserAudioBinding({ R2_USER_AUDIO: { put: () => {} } }), true);
});

test('AC-09-002: Studio PlatformApiClient usage path does not accept content payloads', async () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src/platform/PlatformApiClient.ts'), 'utf8');
  assert.match(src, /recordUsageEvent|reportSanitizedError|login|signup|me|subscription/i);
  assert.doesNotMatch(src, /uploadProjectAudio|putTranscriptToCloud|syncProjectToPostgres/);
});

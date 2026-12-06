import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  verifyShenavaRizehArtifactFile,
  verifyShenavaRizehModelDirectory,
} from '../src/asr-core/ShenavaRizehModelProvenance.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shahab-rizeh-provenance-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function spec(filename, content) {
  return {
    filename,
    expectedBytes: Buffer.byteLength(content),
    sha256Hex: crypto.createHash('sha256').update(content).digest('hex'),
  };
}

test('verifies a regular artifact against exact byte length and SHA-256', (t) => {
  const root = fixture(t);
  const content = Buffer.from('shahab-rizeh-fixture');
  const filePath = path.join(root, 'model.bin');
  fs.writeFileSync(filePath, content);
  assert.deepEqual(verifyShenavaRizehArtifactFile(filePath, spec('model.bin', content)), {
    filename: 'model.bin',
    byteLength: content.length,
    sha256Hex: crypto.createHash('sha256').update(content).digest('hex'),
  });
});

test('rejects an artifact with a mismatched byte length', (t) => {
  const root = fixture(t);
  const filePath = path.join(root, 'model.bin');
  fs.writeFileSync(filePath, 'actual');
  assert.throws(
    () => verifyShenavaRizehArtifactFile(filePath, { filename: 'model.bin', expectedBytes: 99, sha256Hex: '0'.repeat(64) }),
    /SHAHAB_RIZEH_ARTIFACT_SIZE_MISMATCH/,
  );
});

test('rejects an artifact with a mismatched SHA-256 digest', (t) => {
  const root = fixture(t);
  const filePath = path.join(root, 'model.bin');
  fs.writeFileSync(filePath, 'actual');
  assert.throws(
    () => verifyShenavaRizehArtifactFile(filePath, { filename: 'model.bin', expectedBytes: 6, sha256Hex: '0'.repeat(64) }),
    /SHAHAB_RIZEH_ARTIFACT_HASH_MISMATCH/,
  );
});

test('rejects a symbolic link as a model artifact', (t) => {
  const root = fixture(t);
  const target = path.join(root, 'real.bin');
  const link = path.join(root, 'linked.bin');
  fs.writeFileSync(target, 'actual');
  fs.symlinkSync(target, link);
  assert.throws(
    () => verifyShenavaRizehArtifactFile(link, { filename: 'linked.bin', expectedBytes: 6, sha256Hex: '0'.repeat(64) }),
    /SHAHAB_RIZEH_ARTIFACT_NOT_REGULAR_FILE/,
  );
});

test('the Rizeh model directory verifier fails closed when pinned weights are absent', (t) => {
  const root = fixture(t);
  assert.throws(() => verifyShenavaRizehModelDirectory(root), /SHAHAB_RIZEH_ARTIFACT_NOT_REGULAR_FILE|ENOENT/);
});

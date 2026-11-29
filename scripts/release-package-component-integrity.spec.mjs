import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { verifyComponentEntries } from './release-package-component-integrity.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'avp-component-integrity-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function component(filePath, content) {
  return {
    path: filePath,
    sizeBytes: Buffer.byteLength(content),
    sha256: crypto.createHash('sha256').update(content).digest('hex'),
  };
}

test('accepts a regular in-package file with matching size and SHA-256', (t) => {
  const root = fixture(t);
  fs.mkdirSync(path.join(root, 'payload'));
  fs.writeFileSync(path.join(root, 'payload', 'model.bin'), 'model-data');

  assert.doesNotThrow(() => verifyComponentEntries(
    component('payload/model.bin', 'model-data'), root, 'test-target',
  ));
});

test('rejects a component whose content hash does not match', (t) => {
  const root = fixture(t);
  fs.writeFileSync(path.join(root, 'model.bin'), 'tampered');

  assert.throws(
    () => verifyComponentEntries(component('model.bin', 'expected'), root, 'test-target'),
    /RELEASE_COMPONENT_(SIZE|HASH)_MISMATCH/,
  );
});

test('rejects a parent-directory symlink that escapes the package root', (t) => {
  const root = fixture(t);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'avp-component-outside-'));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  fs.writeFileSync(path.join(outside, 'model.bin'), 'model-data');
  fs.symlinkSync(outside, path.join(root, 'linked-payload'), 'dir');

  assert.throws(
    () => verifyComponentEntries(component('linked-payload/model.bin', 'model-data'), root, 'test-target'),
    /RELEASE_COMPONENT_PATH_ESCAPES_PACKAGE/,
  );
});

test('rejects a final-component symlink even when its target is inside the package', (t) => {
  const root = fixture(t);
  fs.writeFileSync(path.join(root, 'real.bin'), 'model-data');
  fs.symlinkSync(path.join(root, 'real.bin'), path.join(root, 'linked.bin'));

  assert.throws(
    () => verifyComponentEntries(component('linked.bin', 'model-data'), root, 'test-target'),
    /RELEASE_COMPONENT_FILE_MISSING/,
  );
});

test('rejects lexical path traversal', (t) => {
  const root = fixture(t);
  assert.throws(
    () => verifyComponentEntries({ path: '../outside.bin', sha256: null, sizeBytes: 0 }, root, 'test-target'),
    /RELEASE_COMPONENT_PATH_ESCAPES_PACKAGE/,
  );
});

test('accepts a declared absent optional component only when it is absent', (t) => {
  const root = fixture(t);
  assert.doesNotThrow(() => verifyComponentEntries(
    { path: 'optional/model.bin', sha256: null, sizeBytes: 0 }, root, 'test-target',
  ));
  fs.mkdirSync(path.join(root, 'optional'));
  fs.writeFileSync(path.join(root, 'optional', 'model.bin'), 'unexpected');

  assert.throws(
    () => verifyComponentEntries(
      { path: 'optional/model.bin', sha256: null, sizeBytes: 0 }, root, 'test-target',
    ),
    /RELEASE_COMPONENT_MISSING_STATE_MISMATCH/,
  );
});

test('rejects a missing component beneath an external symlink', (t) => {
  const root = fixture(t);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'avp-component-outside-'));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  fs.symlinkSync(outside, path.join(root, 'linked-payload'), 'dir');

  assert.throws(
    () => verifyComponentEntries(
      { path: 'linked-payload/optional.bin', sha256: null, sizeBytes: 0 }, root, 'test-target',
    ),
    /RELEASE_COMPONENT_PATH_ESCAPES_PACKAGE/,
  );
});

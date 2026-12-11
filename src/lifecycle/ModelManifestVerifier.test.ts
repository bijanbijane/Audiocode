import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  findCatalogModel,
  ModelCatalogVerifyError,
  verifySignedModelCatalog,
} from './ModelManifestVerifier';
import { MODEL_CATALOG_PUBLIC_KEYS } from './modelCatalogPublicKeys';

const here = path.dirname(fileURLToPath(import.meta.url));
const catalogDir = path.resolve(here, '../../cloudflare/backend/model-catalog/v1');

test('verifySignedModelCatalog: accepts exact-byte signed staging catalog', async () => {
  const raw = new Uint8Array(fs.readFileSync(path.join(catalogDir, 'manifest.json')));
  const sig = fs.readFileSync(path.join(catalogDir, 'manifest.sig'), 'utf8').trim();
  const catalog = await verifySignedModelCatalog(raw, sig);
  assert.equal(catalog.schemaVersion, 2);
  assert.equal(catalog.keyId, MODEL_CATALOG_PUBLIC_KEYS[0]?.keyId);
  const model = findCatalogModel(catalog, 'shenava-rizen-fa-fastconformer-int8', '1.0.0');
  assert.ok(model);
  assert.equal(model?.artifacts.length, 2);
});

test('verifySignedModelCatalog: rejects tampered manifest bytes', async () => {
  const original = fs.readFileSync(path.join(catalogDir, 'manifest.json'), 'utf8');
  // Keep valid JSON while changing signed payload (flip a hex digit inside a sha256 field).
  const tampered = original.replace(
    '6bdd4ab80626ddfe0b19338a5c96fcc4f2021ad78899cece20a805a48dc5250d',
    '6bdd4ab80626ddfe0b19338a5c96fcc4f2021ad78899cece20a805a48dc5250e',
  );
  assert.notEqual(tampered, original);
  const sig = fs.readFileSync(path.join(catalogDir, 'manifest.sig'), 'utf8').trim();
  await assert.rejects(
    () => verifySignedModelCatalog(new TextEncoder().encode(tampered), sig),
    (err: unknown) => err instanceof ModelCatalogVerifyError && err.code === 'MODEL_SIGNATURE_INVALID',
  );
});

test('verifySignedModelCatalog: rejects unknown key id', async () => {
  const raw = new Uint8Array(fs.readFileSync(path.join(catalogDir, 'manifest.json')));
  const sig = fs.readFileSync(path.join(catalogDir, 'manifest.sig'), 'utf8').trim();
  await assert.rejects(
    () =>
      verifySignedModelCatalog(raw, sig, {
        keys: [{ keyId: 'other-key', publicKeySpkiBase64: MODEL_CATALOG_PUBLIC_KEYS[0]!.publicKeySpkiBase64 }],
      }),
    (err: unknown) => err instanceof ModelCatalogVerifyError && err.code === 'MODEL_CATALOG_KEY_UNKNOWN',
  );
});

test('verifySignedModelCatalog: rejects expired catalog', async () => {
  const raw = new Uint8Array(fs.readFileSync(path.join(catalogDir, 'manifest.json')));
  const sig = fs.readFileSync(path.join(catalogDir, 'manifest.sig'), 'utf8').trim();
  await assert.rejects(
    () => verifySignedModelCatalog(raw, sig, { nowMs: Date.parse('2099-01-01T00:00:00.000Z') }),
    (err: unknown) => err instanceof ModelCatalogVerifyError && err.code === 'MODEL_CATALOG_EXPIRED',
  );
});

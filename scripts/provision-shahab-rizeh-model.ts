import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { LocalSherpaNeuralEngine } from '../src/asr-core/LocalSherpaNeuralEngine';
import { findCatalogModelManifest } from '../src/lifecycle/CanonicalModelProvenance';
import {
  SHENAVA_RIZEH_MODEL_PROVENANCE,
  verifyShenavaRizehModelDirectory,
} from '../src/asr-core/ShenavaRizehModelProvenance.mjs';

async function main(): Promise<void> {
  const engine = new LocalSherpaNeuralEngine();
  const artifacts = await engine.ensureShenavaRizehModelArtifacts();
  const verified = verifyShenavaRizehModelDirectory(artifacts.rootDir);
  const canonical = findCatalogModelManifest(SHENAVA_RIZEH_MODEL_PROVENANCE.modelId);
  if (!canonical) throw new Error('SHAHAB_RIZEH_CANONICAL_MANIFEST_MISSING');

  const licenseSource = path.resolve('licenses/Apache-2.0.txt');
  if (!fs.existsSync(licenseSource)) throw new Error('SHAHAB_RIZEH_APACHE_LICENSE_SOURCE_MISSING');
  const licenseText = fs.readFileSync(licenseSource, 'utf8');
  if (!licenseText.startsWith('Apache License\nVersion 2.0') || !licenseText.includes('TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION')) {
    throw new Error('SHAHAB_RIZEH_APACHE_LICENSE_TEXT_INVALID');
  }
  const licensePath = path.join(artifacts.rootDir, 'LICENSE');
  if (fs.existsSync(licensePath)) {
    const existingLicense = fs.readFileSync(licensePath, 'utf8');
    if (!existingLicense.startsWith('Apache License\nVersion 2.0') || !existingLicense.includes('TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION')) {
      throw new Error('SHAHAB_RIZEH_EXISTING_LICENSE_CONFLICT');
    }
  } else {
    fs.copyFileSync(licenseSource, licensePath);
  }

  const noticePath = path.join(artifacts.rootDir, 'NOTICE');
  const expectedNotice = SHENAVA_RIZEH_MODEL_PROVENANCE.attributionNotice + '\n';
  if (fs.existsSync(noticePath)) {
    const existingNotice = fs.readFileSync(noticePath, 'utf8');
    if (!existingNotice.includes(SHENAVA_RIZEH_MODEL_PROVENANCE.attributionNotice)) {
      throw new Error('SHAHAB_RIZEH_EXISTING_NOTICE_CONFLICT');
    }
  } else {
    fs.writeFileSync(noticePath, expectedNotice, 'utf8');
  }

  const modelManifest = {
    schemaVersion: 1,
    modelId: SHENAVA_RIZEH_MODEL_PROVENANCE.modelId,
    upstreamModelId: SHENAVA_RIZEH_MODEL_PROVENANCE.upstreamModelId,
    upstreamRepository: SHENAVA_RIZEH_MODEL_PROVENANCE.upstreamRepository,
    upstreamRevisionSha: SHENAVA_RIZEH_MODEL_PROVENANCE.upstreamRevisionSha,
    version: SHENAVA_RIZEH_MODEL_PROVENANCE.version,
    architecture: SHENAVA_RIZEH_MODEL_PROVENANCE.architecture,
    quantization: SHENAVA_RIZEH_MODEL_PROVENANCE.quantization,
    language: SHENAVA_RIZEH_MODEL_PROVENANCE.language,
    licenseSpdx: SHENAVA_RIZEH_MODEL_PROVENANCE.licenseSpdx,
    attributionNotice: SHENAVA_RIZEH_MODEL_PROVENANCE.attributionNotice,
    licensing: canonical.licensing,
    provenance: { ...canonical.provenance, localDistributionAvailability: 'LOCAL_USER_IMPORT_OR_PACK' },
    artifacts: verified.files,
    licenseFile: {
      filename: 'LICENSE',
      byteLength: fs.statSync(licensePath).size,
      sha256Hex: crypto.createHash('sha256').update(fs.readFileSync(licensePath)).digest('hex'),
    },
    noticeFile: {
      filename: 'NOTICE',
      byteLength: fs.statSync(noticePath).size,
      sha256Hex: crypto.createHash('sha256').update(fs.readFileSync(noticePath)).digest('hex'),
    },
  };
  const modelManifestPath = path.join(artifacts.rootDir, 'model-manifest.json');
  const serializedModelManifest = JSON.stringify(modelManifest, null, 2) + '\n';
  if (fs.existsSync(modelManifestPath)) {
    if (fs.readFileSync(modelManifestPath, 'utf8') !== serializedModelManifest) {
      throw new Error('SHAHAB_RIZEH_EXISTING_MODEL_MANIFEST_CONFLICT');
    }
  } else {
    fs.writeFileSync(modelManifestPath, serializedModelManifest, 'utf8');
  }
  process.stdout.write(JSON.stringify({
    status: 'verified',
    modelId: modelManifest.modelId,
    modelBytes: artifacts.modelOnnxBytes,
    modelSha256: artifacts.modelOnnxSha256Hex,
    tokensBytes: artifacts.tokensBytes,
    tokensSha256: artifacts.tokensSha256Hex,
    sampleWavAvailable: Boolean(artifacts.sampleWavPath),
    modelManifest: path.join(artifacts.rootDir, 'model-manifest.json'),
  }, null, 2) + '\n');
}

void main().catch((error: unknown) => {
  process.stderr.write((error instanceof Error ? error.message : String(error)) + '\n');
  process.exitCode = 1;
});

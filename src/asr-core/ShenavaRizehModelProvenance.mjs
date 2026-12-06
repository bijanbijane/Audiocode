import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { SHENAVA_RIZEH_MODEL_PROVENANCE } from './ShenavaRizehModelMetadata.mjs';

export { SHENAVA_RIZEH_MODEL_PROVENANCE };

export function verifyShenavaRizehArtifactFile(filePath, artifact) {
  const resolved = path.resolve(filePath);
  const stat = fs.lstatSync(resolved);
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new Error('SHAHAB_RIZEH_ARTIFACT_NOT_REGULAR_FILE: ' + artifact.filename);
  }
  if (stat.size !== artifact.expectedBytes) {
    throw new Error('SHAHAB_RIZEH_ARTIFACT_SIZE_MISMATCH: ' + artifact.filename);
  }
  const sha256Hex = crypto.createHash('sha256').update(fs.readFileSync(resolved)).digest('hex');
  if (sha256Hex !== artifact.sha256Hex) {
    throw new Error('SHAHAB_RIZEH_ARTIFACT_HASH_MISMATCH: ' + artifact.filename);
  }
  return Object.freeze({ filename: artifact.filename, byteLength: stat.size, sha256Hex });
}

export function verifyShenavaRizehModelDirectory(modelDir) {
  const root = path.resolve(modelDir);
  const rootStat = fs.lstatSync(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    throw new Error('SHAHAB_RIZEH_MODEL_DIRECTORY_INVALID');
  }
  const files = SHENAVA_RIZEH_MODEL_PROVENANCE.artifacts.map((artifact) =>
    verifyShenavaRizehArtifactFile(path.join(root, artifact.filename), artifact),
  );
  return Object.freeze({ rootDir: root, files });
}

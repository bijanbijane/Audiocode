import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const SHENAVA_RIZEH_MODEL_PROVENANCE = Object.freeze({
  modelId: 'shenava-rizen-fa-fastconformer-int8',
  upstreamModelId: 'Reza2kn/Shenava-Rizeh',
  upstreamRepository: 'https://huggingface.co/Reza2kn/Shenava-Rizeh-v1.0-sherpa-onnx',
  upstreamRevisionSha: '14ca75f0c5c6',
  version: '1.0.0',
  displayName: 'Reza2kn/Shenava-Rizeh v1.0 (NeMo FastConformer CTC INT8)',
  architecture: 'NeMo FastConformer-CTC',
  quantization: 'INT8',
  language: 'fa',
  licenseSpdx: 'Apache-2.0',
  attributionNotice: 'Reza2kn/Shenava-Rizeh v1.0; Persian NeMo FastConformer CTC INT8 export. Source: https://huggingface.co/Reza2kn/Shenava-Rizeh-v1.0-sherpa-onnx',
  artifacts: Object.freeze([
    Object.freeze({
      filename: 'model.int8.onnx',
      expectedBytes: 38_183_269,
      sha256Hex: '6bdd4ab80626ddfe0b19338a5c96fcc4f2021ad78899cece20a805a48dc5250d',
      role: 'weights',
    }),
    Object.freeze({
      filename: 'tokens.txt',
      expectedBytes: 12_236,
      sha256Hex: '8e192963f6e666dfa5721e5cbd4710bc1ef592460a45f08cefc94b2db16a6954',
      role: 'vocabulary',
    }),
  ]),
});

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

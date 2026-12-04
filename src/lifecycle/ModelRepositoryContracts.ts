export type ModelArchitecture = 'FASTCONFORMER_CTC' | 'WHISPER_SEQ2SEQ' | 'ZIPFORMER_TRANSDUCER';

export const MODEL_REPOSITORY_ROOT_DIR = 'ai-models';
export const MODEL_ARTIFACT_MANIFEST_FILE = 'manifest.json';

export type ModelRepositoryErrorCode =
  | 'MODEL_INTEGRITY_FAILURE'
  | 'MODEL_MANIFEST_INVALID'
  | 'MODEL_REGISTRY_CORRUPTED'
  | 'MODEL_STORAGE_UNAVAILABLE'
  | 'MODEL_NOT_INSTALLED';

export class ModelRepositoryError extends Error {
  public readonly code: ModelRepositoryErrorCode;
  public readonly cause?: unknown;

  constructor(code: ModelRepositoryErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = 'ModelRepositoryError';
    this.code = code;
    this.cause = cause;
  }
}

export interface StoredModelChunkMetadata {
  readonly index: number;
  readonly byteLength: number;
  readonly sha256Hex: string;
}

export interface StoredModelArtifactManifest {
  readonly modelId: string;
  readonly version: string;
  readonly architecture: ModelArchitecture;
  readonly fileName: string;
  readonly totalBytes: number;
  readonly sha256Hex: string;
  readonly chunkCount: number;
  readonly storageDirectory: string;
  readonly installedAtMs: number;
  readonly chunks: readonly StoredModelChunkMetadata[];
}

const SAFE_SEGMENT_RE = /^[a-zA-Z0-9._-]+$/;
const SHA256_RE = /^[a-f0-9]{64}$/;

export function formatModelChunkFileName(index: number): string {
  if (!Number.isInteger(index) || index < 0) {
    throw new ModelRepositoryError(
      'MODEL_MANIFEST_INVALID',
      `Invalid chunk index: ${String(index)}`,
    );
  }
  return `chunk_${String(index).padStart(5, '0')}.bin`;
}

export function validateModelPathSegment(segment: string, fieldName: string): string {
  const trimmed = typeof segment === 'string' ? segment.trim() : '';
  if (
    !trimmed ||
    trimmed === '.' ||
    trimmed === '..' ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('..') ||
    !SAFE_SEGMENT_RE.test(trimmed)
  ) {
    throw new ModelRepositoryError(
      'MODEL_MANIFEST_INVALID',
      `Unsafe or invalid ${fieldName} path segment: "${String(segment)}"`,
    );
  }
  return trimmed;
}

export function validateStoredModelArtifactManifest(
  parsed: unknown,
  expectedDirectory: string,
): StoredModelArtifactManifest {
  if (!parsed || typeof parsed !== 'object') {
    throw new ModelRepositoryError(
      'MODEL_MANIFEST_INVALID',
      `Stored manifest in "${expectedDirectory}" is not a JSON object.`,
    );
  }
  const obj = parsed as Record<string, unknown>;
  const modelId = validateModelPathSegment(String(obj.modelId ?? ''), 'modelId');
  const version = validateModelPathSegment(String(obj.version ?? ''), 'version');
  const storageDirectory = validateModelPathSegment(
    String(obj.storageDirectory ?? expectedDirectory),
    'storageDirectory',
  );
  if (storageDirectory !== expectedDirectory) {
    throw new ModelRepositoryError(
      'MODEL_MANIFEST_INVALID',
      `Stored manifest storageDirectory "${storageDirectory}" does not match directory "${expectedDirectory}".`,
    );
  }

  const architecture =
    obj.architecture === 'WHISPER_SEQ2SEQ' ? 'WHISPER_SEQ2SEQ' : 'FASTCONFORMER_CTC';
  const fileName = validateModelPathSegment(String(obj.fileName ?? 'model.onnx'), 'fileName');
  const totalBytes = Number(obj.totalBytes);
  const chunkCount = Number(obj.chunkCount);
  const sha256Hex = String(obj.sha256Hex ?? '').toLowerCase();

  if (!Number.isSafeInteger(totalBytes) || totalBytes <= 0) {
    throw new ModelRepositoryError(
      'MODEL_MANIFEST_INVALID',
      `Stored manifest in "${expectedDirectory}" has invalid totalBytes.`,
    );
  }
  if (!Number.isSafeInteger(chunkCount) || chunkCount <= 0) {
    throw new ModelRepositoryError(
      'MODEL_MANIFEST_INVALID',
      `Stored manifest in "${expectedDirectory}" has invalid chunkCount.`,
    );
  }
  if (!SHA256_RE.test(sha256Hex)) {
    throw new ModelRepositoryError(
      'MODEL_MANIFEST_INVALID',
      `Stored manifest in "${expectedDirectory}" has invalid sha256Hex.`,
    );
  }
  if (!Array.isArray(obj.chunks) || obj.chunks.length !== chunkCount) {
    throw new ModelRepositoryError(
      'MODEL_MANIFEST_INVALID',
      `Stored manifest in "${expectedDirectory}" chunk list length mismatch.`,
    );
  }

  let byteSum = 0;
  const chunks: StoredModelChunkMetadata[] = [];
  for (let i = 0; i < obj.chunks.length; i++) {
    const rawChunk = obj.chunks[i] as Record<string, unknown>;
    const idx = Number(rawChunk?.index);
    const byteLength = Number(rawChunk?.byteLength);
    const chunkSha = String(rawChunk?.sha256Hex ?? '').toLowerCase();
    if (
      idx !== i ||
      !Number.isSafeInteger(byteLength) ||
      byteLength <= 0 ||
      !SHA256_RE.test(chunkSha)
    ) {
      throw new ModelRepositoryError(
        'MODEL_MANIFEST_INVALID',
        `Stored manifest chunk #${i} in "${expectedDirectory}" is invalid.`,
      );
    }
    byteSum += byteLength;
    chunks.push({ index: idx, byteLength, sha256Hex: chunkSha });
  }

  if (byteSum !== totalBytes) {
    throw new ModelRepositoryError(
      'MODEL_MANIFEST_INVALID',
      `Stored manifest byte sum (${byteSum}) does not match totalBytes (${totalBytes}).`,
    );
  }

  return {
    modelId,
    version,
    architecture,
    fileName,
    totalBytes,
    sha256Hex,
    chunkCount,
    storageDirectory,
    installedAtMs: Number(obj.installedAtMs) || Date.now(),
    chunks,
  };
}

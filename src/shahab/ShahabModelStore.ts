import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface ShahabModelFileEntry {
  readonly path: string;
  readonly role?: string;
  readonly mandatory?: boolean;
  readonly sizeBytes?: number;
  readonly sha256?: string;
}

export interface ShahabModelManifest {
  readonly schemaVersion: string;
  readonly modelId: string;
  readonly version: string;
  readonly language?: string;
  readonly architecture?: string;
  readonly sampleRate?: number;
  readonly upstream?: {
    readonly repository?: string;
    readonly commitSha?: string;
    readonly license?: string;
  };
  readonly files?: readonly ShahabModelFileEntry[];
}

export interface ShahabMetadataIntegrityAudit {
  readonly verifiedAtUtc: string;
  readonly manifestExists: boolean;
  readonly manifestSha256: string | null;
  readonly parameterCountConsistent: boolean;
  readonly transportCompressionVerified: boolean;
  readonly cryptographicSignatureStatus: 'VERIFIED' | 'UNCONFIGURED' | 'INVALID';
  readonly missingArtifactFiles: readonly string[];
  readonly warnings: readonly string[];
}

export function resolveDefaultShahabModelDir(): string {
  const configured = process.env.SHAHAB_MODEL_DIR?.trim();
  if (configured) {
    return path.resolve(configured);
  }
  return path.resolve(process.cwd(), 'models', 'persian-zipformer-transducer', '1.0.0');
}

export function hashFileSha256BoundedSync(filePath: string, chunkBytes = 1024 * 1024): string {
  const resolved = path.resolve(filePath);
  const safeChunkSize = Math.max(4096, Math.min(8 * 1024 * 1024, Math.floor(chunkBytes)));
  const fd = fs.openSync(resolved, 'r');
  try {
    const hash = crypto.createHash('sha256');
    const buf = Buffer.allocUnsafe(safeChunkSize);
    while (true) {
      const read = fs.readSync(fd, buf, 0, safeChunkSize, null);
      if (read <= 0) break;
      hash.update(read === safeChunkSize ? buf : buf.subarray(0, read));
    }
    return hash.digest('hex');
  } finally {
    fs.closeSync(fd);
  }
}

export function loadShahabModelManifest(modelDir = resolveDefaultShahabModelDir()): ShahabModelManifest | null {
  const manifestPath = path.join(modelDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as ShahabModelManifest;
  } catch {
    return null;
  }
}

export function auditShahabMetadataIntegrity(params: {
  readonly parameterLineage?: {
    readonly inheritedFrozenParameters?: number;
    readonly nonTrainableConstantsElements?: number;
  } | null;
  readonly compactModelState?: {
    readonly recommendation?: string;
    readonly candidates?: ReadonlyArray<{ readonly transportCompressedMiB?: number | null }>;
  } | null;
  readonly manifestPath: string;
  readonly publicKeyPem?: string | null;
}): ShahabMetadataIntegrityAudit {
  const warnings: string[] = [];
  const missingArtifactFiles: string[] = [];
  let manifestExists = false;
  let manifestSha256: string | null = null;
  let cryptographicSignatureStatus: 'VERIFIED' | 'UNCONFIGURED' | 'INVALID' = 'UNCONFIGURED';

  if (fs.existsSync(params.manifestPath)) {
    manifestExists = true;
    const rawManifest = fs.readFileSync(params.manifestPath);
    manifestSha256 = crypto.createHash('sha256').update(rawManifest).digest('hex');

    try {
      const parsed = JSON.parse(rawManifest.toString('utf8')) as ShahabModelManifest;
      const modelDir = path.dirname(params.manifestPath);
      for (const fileEntry of parsed.files ?? []) {
        if (fileEntry.mandatory) {
          const full = path.join(modelDir, fileEntry.path);
          if (!fs.existsSync(full)) {
            missingArtifactFiles.push(fileEntry.path);
          }
        }
      }
      if (missingArtifactFiles.length > 0) {
        warnings.push(
          `Missing mandatory ONNX/vocab files on disk: ${missingArtifactFiles.join(', ')}`,
        );
      }

      const sigPath = `${params.manifestPath}.sig`;
      if (params.publicKeyPem && fs.existsSync(sigPath)) {
        try {
          const sigBytes = fs.readFileSync(sigPath);
          const ok = crypto.verify(null, rawManifest, params.publicKeyPem, sigBytes);
          cryptographicSignatureStatus = ok ? 'VERIFIED' : 'INVALID';
          if (!ok) {
            warnings.push('Manifest Ed25519 signature verification failed.');
          }
        } catch {
          cryptographicSignatureStatus = 'INVALID';
          warnings.push('Manifest Ed25519 signature parsing failed.');
        }
      }
    } catch {
      warnings.push('Failed to parse SHAHAB manifest JSON.');
    }
  } else {
    warnings.push('SHAHAB manifest.json not found in configured model directory.');
  }

  const parameterCountConsistent = Boolean(
    params.parameterLineage &&
      typeof params.parameterLineage.inheritedFrozenParameters === 'number' &&
      params.parameterLineage.inheritedFrozenParameters > 0,
  );

  const transportCompressionVerified = Boolean(
    params.compactModelState?.candidates?.some(
      (c) => typeof c.transportCompressedMiB === 'number' && c.transportCompressedMiB > 0,
    ),
  );

  return {
    verifiedAtUtc: new Date().toISOString(),
    manifestExists,
    manifestSha256,
    parameterCountConsistent,
    transportCompressionVerified,
    cryptographicSignatureStatus,
    missingArtifactFiles,
    warnings,
  };
}

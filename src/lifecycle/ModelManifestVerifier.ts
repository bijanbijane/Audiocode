/**
 * Exact-byte Ed25519 verification for signed model catalogs (UDBR Phase 1).
 * Signature covers raw UTF-8 manifest bytes; never re-serialize before verify.
 */

import { MODEL_CATALOG_PUBLIC_KEYS } from './modelCatalogPublicKeys';

export type ModelCatalogVerifyErrorCode =
  | 'MODEL_MANIFEST_INVALID'
  | 'MODEL_SIGNATURE_INVALID'
  | 'MODEL_CATALOG_EXPIRED'
  | 'MODEL_CATALOG_KEY_UNKNOWN'
  | 'MODEL_REVOKED';

export class ModelCatalogVerifyError extends Error {
  readonly code: ModelCatalogVerifyErrorCode;
  constructor(code: ModelCatalogVerifyErrorCode, message: string) {
    super(message);
    this.name = 'ModelCatalogVerifyError';
    this.code = code;
  }
}

export interface SignedCatalogEnvelope {
  readonly schemaVersion: number;
  readonly catalogVersion: string;
  readonly generatedAt: string;
  readonly expiresAt: string;
  readonly keyId: string;
  readonly revocationEpoch: number;
  readonly models: readonly ModelCatalogEntry[];
}

export interface ModelCatalogArtifact {
  readonly artifactId: string;
  readonly role: string;
  readonly fileName: string;
  readonly format: string;
  readonly byteLength: number;
  readonly sha256: string;
  readonly mediaType: string;
  readonly url: string;
  readonly etag: string;
  readonly rangeSupported: boolean;
  readonly chunkSizeBytes: number;
  readonly required: boolean;
}

export interface ModelCatalogEntry {
  readonly modelId: string;
  readonly modelVersion: string;
  readonly releaseChannel: string;
  readonly displayName: string;
  readonly architecture: string;
  readonly aliases?: readonly string[];
  readonly artifacts: readonly ModelCatalogArtifact[];
  readonly release: {
    readonly releasedAt: string;
    readonly minimumAppVersion: string;
    readonly revoked: boolean;
    readonly revocationReason?: string;
  };
}

const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
const SAFE_CATALOG_URL_RE = /^\/api\/v1\/model-artifacts\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;

function decodeBase64Url(input: string): Uint8Array {
  const normalized = input.trim().replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + pad);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

async function importSpkiPublicKey(spkiBase64: string): Promise<CryptoKey> {
  // Pinned keys are classic base64 SPKI DER.
  const classic = atob(spkiBase64);
  const bytes = new Uint8Array(classic.length);
  for (let i = 0; i < classic.length; i += 1) bytes[i] = classic.charCodeAt(i);
  return crypto.subtle.importKey('spki', bytes, { name: 'Ed25519' }, false, ['verify']);
}

function assertCatalogShape(value: unknown): asserts value is SignedCatalogEnvelope {
  if (!value || typeof value !== 'object') {
    throw new ModelCatalogVerifyError('MODEL_MANIFEST_INVALID', 'Catalog is not an object.');
  }
  const c = value as SignedCatalogEnvelope;
  if (c.schemaVersion !== 2) {
    throw new ModelCatalogVerifyError('MODEL_MANIFEST_INVALID', 'Unsupported catalog schemaVersion.');
  }
  if (typeof c.catalogVersion !== 'string' || !c.catalogVersion) {
    throw new ModelCatalogVerifyError('MODEL_MANIFEST_INVALID', 'Missing catalogVersion.');
  }
  if (typeof c.keyId !== 'string' || !c.keyId) {
    throw new ModelCatalogVerifyError('MODEL_MANIFEST_INVALID', 'Missing keyId.');
  }
  if (typeof c.expiresAt !== 'string' || Number.isNaN(Date.parse(c.expiresAt))) {
    throw new ModelCatalogVerifyError('MODEL_MANIFEST_INVALID', 'Invalid expiresAt.');
  }
  if (!Array.isArray(c.models) || c.models.length === 0) {
    throw new ModelCatalogVerifyError('MODEL_MANIFEST_INVALID', 'Catalog models[] is empty.');
  }
  for (const model of c.models) {
    if (!model?.modelId || !model.modelVersion || !Array.isArray(model.artifacts)) {
      throw new ModelCatalogVerifyError('MODEL_MANIFEST_INVALID', 'Model entry incomplete.');
    }
    if (model.release?.revoked) {
      throw new ModelCatalogVerifyError(
        'MODEL_REVOKED',
        `Model ${model.modelId}@${model.modelVersion} is revoked.`,
      );
    }
    for (const artifact of model.artifacts) {
      if (
        !artifact?.fileName ||
        !Number.isSafeInteger(artifact.byteLength) ||
        artifact.byteLength <= 0 ||
        !SHA256_HEX_RE.test(String(artifact.sha256 || '').toLowerCase()) ||
        !SAFE_CATALOG_URL_RE.test(artifact.url)
      ) {
        throw new ModelCatalogVerifyError(
          'MODEL_MANIFEST_INVALID',
          `Invalid artifact descriptor for ${model.modelId}.`,
        );
      }
    }
  }
}

export async function verifySignedModelCatalog(
  rawManifestBytes: Uint8Array,
  signatureBase64Url: string,
  options?: { readonly nowMs?: number; readonly keys?: typeof MODEL_CATALOG_PUBLIC_KEYS },
): Promise<SignedCatalogEnvelope> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8').decode(rawManifestBytes));
  } catch {
    throw new ModelCatalogVerifyError('MODEL_MANIFEST_INVALID', 'Manifest JSON parse failed.');
  }
  assertCatalogShape(parsed);

  const keys = options?.keys ?? MODEL_CATALOG_PUBLIC_KEYS;
  const pinned = keys.find((k) => k.keyId === parsed.keyId);
  if (!pinned) {
    throw new ModelCatalogVerifyError(
      'MODEL_CATALOG_KEY_UNKNOWN',
      `Unknown catalog keyId: ${parsed.keyId}`,
    );
  }

  const nowMs = options?.nowMs ?? Date.now();
  if (Date.parse(parsed.expiresAt) <= nowMs) {
    throw new ModelCatalogVerifyError('MODEL_CATALOG_EXPIRED', 'Catalog expired.');
  }

  const publicKey = await importSpkiPublicKey(pinned.publicKeySpkiBase64);
  const signature = new Uint8Array(decodeBase64Url(signatureBase64Url));
  const data = new Uint8Array(rawManifestBytes);
  const ok = await crypto.subtle.verify('Ed25519', publicKey, signature, data);
  if (!ok) {
    throw new ModelCatalogVerifyError('MODEL_SIGNATURE_INVALID', 'Ed25519 catalog signature failed.');
  }
  return parsed;
}

export function findCatalogModel(
  catalog: SignedCatalogEnvelope,
  modelId: string,
  modelVersion?: string,
): ModelCatalogEntry | null {
  const matches = catalog.models.filter(
    (m) =>
      m.modelId === modelId ||
      (Array.isArray(m.aliases) && m.aliases.includes(modelId)),
  );
  if (matches.length === 0) return null;
  if (modelVersion) {
    return matches.find((m) => m.modelVersion === modelVersion) ?? null;
  }
  return matches[0] ?? null;
}

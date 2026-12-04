export type ModelTier = 'GROUP_A' | 'GROUP_B';
export type SubscriptionPlan = 'FREE' | 'PRO' | 'ENTERPRISE';
export type ModelLifecycleStatus = 'ACTIVE' | 'SUPPORTED' | 'DEPRECATED' | 'REVOKED';

export interface OfflineLicenseLeasePayload {
  readonly licenseId: string;
  readonly userId: string;
  readonly displayName: string;
  readonly plan: SubscriptionPlan;
  readonly issuedAtMs: number;
  readonly offlineGraceExpiresAtMs: number;
  readonly allowedModelTiers: readonly ModelTier[];
  readonly deviceFingerprint: string;
}

export interface SignedEnvelope<T> {
  readonly payloadBase64: string;
  readonly signatureBase64: string;
  readonly algorithm: 'Ed25519';
  readonly keyVersion: number;
  readonly decodedPreview?: T;
}

export interface SignedModelChunk {
  readonly index: number;
  readonly url: string;
  readonly byteOffset: number;
  readonly byteLength: number;
  readonly sha256Hex: string;
}

export interface SignedModelManifest {
  readonly modelId: string;
  readonly version: string;
  readonly status: ModelLifecycleStatus;
  readonly tier: ModelTier;
  readonly totalBytes: number;
  readonly chunkSizeBytes: number;
  readonly chunks: readonly SignedModelChunk[];
  readonly issuedAtMs: number;
}

export interface LicenseVerificationResult {
  readonly valid: boolean;
  readonly reason: string;
  readonly payload: OfflineLicenseLeasePayload | null;
  readonly allowedModelTiers: readonly ModelTier[];
}

export interface ManifestVerificationResult {
  readonly valid: boolean;
  readonly reason: string;
  readonly manifest: SignedModelManifest | null;
}

function base64ToUint8Array(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodePayloadJson<T>(payloadBase64: string): T | null {
  try {
    const bytes = base64ToUint8Array(payloadBase64);
    const json = new TextDecoder().decode(bytes);
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

async function verifyEd25519Signature(
  payloadBase64: string,
  signatureBase64: string,
  publicKeySpkiBase64: string,
): Promise<boolean> {
  try {
    const spkiBytes = base64ToUint8Array(publicKeySpkiBase64);
    const sigBytes = base64ToUint8Array(signatureBase64);
    const msgBytes = new TextEncoder().encode(payloadBase64);

    if (typeof globalThis.crypto?.subtle !== 'undefined') {
      const spkiBuffer = spkiBytes.buffer.slice(
        spkiBytes.byteOffset,
        spkiBytes.byteOffset + spkiBytes.byteLength,
      ) as ArrayBuffer;
      const sigBuffer = sigBytes.buffer.slice(
        sigBytes.byteOffset,
        sigBytes.byteOffset + sigBytes.byteLength,
      ) as ArrayBuffer;
      const msgBuffer = msgBytes.buffer.slice(
        msgBytes.byteOffset,
        msgBytes.byteOffset + msgBytes.byteLength,
      ) as ArrayBuffer;

      const key = await globalThis.crypto.subtle.importKey(
        'spki',
        spkiBuffer,
        { name: 'Ed25519' },
        false,
        ['verify'],
      );
      return await globalThis.crypto.subtle.verify(
        'Ed25519',
        key,
        sigBuffer,
        msgBuffer,
      );
    }
    return false;
  } catch {
    return false;
  }
}

export class OfflineCryptoVerifier {
  public static async verifyOfflineLicense(
    envelope: SignedEnvelope<OfflineLicenseLeasePayload>,
    publicKeySpkiBase64: string,
    _issuedReferenceMs?: number,
    nowMs: number = Date.now(),
  ): Promise<LicenseVerificationResult> {
    if (!envelope || envelope.algorithm !== 'Ed25519') {
      return {
        valid: false,
        reason: 'UNSUPPORTED_SIGNATURE_ALGORITHM',
        payload: null,
        allowedModelTiers: ['GROUP_A'],
      };
    }

    const sigOk = await verifyEd25519Signature(
      envelope.payloadBase64,
      envelope.signatureBase64,
      publicKeySpkiBase64,
    );
    if (!sigOk) {
      return {
        valid: false,
        reason: 'INVALID_ED25519_SIGNATURE',
        payload: null,
        allowedModelTiers: ['GROUP_A'],
      };
    }

    const payload = decodePayloadJson<OfflineLicenseLeasePayload>(envelope.payloadBase64);
    if (!payload) {
      return {
        valid: false,
        reason: 'MALFORMED_LICENSE_PAYLOAD',
        payload: null,
        allowedModelTiers: ['GROUP_A'],
      };
    }

    if (nowMs > payload.offlineGraceExpiresAtMs) {
      // Data hostage prevention: Group A DSP and project export always remain available
      return {
        valid: false,
        reason: 'OFFLINE_GRACE_EXPIRED',
        payload,
        allowedModelTiers: ['GROUP_A'],
      };
    }

    return {
      valid: true,
      reason: 'SIGNATURE_VERIFIED_OFFLINE',
      payload,
      allowedModelTiers: payload.allowedModelTiers,
    };
  }

  public static async verifyModelManifest(
    envelope: SignedEnvelope<SignedModelManifest>,
    publicKeySpkiBase64: string,
  ): Promise<ManifestVerificationResult> {
    if (!envelope || envelope.algorithm !== 'Ed25519') {
      return { valid: false, reason: 'UNSUPPORTED_SIGNATURE_ALGORITHM', manifest: null };
    }

    const sigOk = await verifyEd25519Signature(
      envelope.payloadBase64,
      envelope.signatureBase64,
      publicKeySpkiBase64,
    );
    if (!sigOk) {
      return { valid: false, reason: 'INVALID_ED25519_SIGNATURE', manifest: null };
    }

    const manifest = decodePayloadJson<SignedModelManifest>(envelope.payloadBase64);
    if (!manifest) {
      return { valid: false, reason: 'MALFORMED_MANIFEST_PAYLOAD', manifest: null };
    }

    if (manifest.status === 'REVOKED') {
      return { valid: false, reason: 'MODEL_REVOKED', manifest };
    }

    return { valid: true, reason: 'MANIFEST_VERIFIED', manifest };
  }
}

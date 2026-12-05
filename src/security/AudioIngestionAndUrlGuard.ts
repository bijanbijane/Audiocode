import crypto from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import type {
  AudioIngestionInspectionResult,
  RemoteUrlPolicy,
  SsrfValidationDecision,
} from './SpeechSecurityContracts';

export const DEFAULT_REMOTE_URL_POLICY: RemoteUrlPolicy = Object.freeze({
  remoteFetchEnabled: false,
  allowedHostPatterns: [],
  requireTls: true,
  maxRedirects: 0,
  maxResponseBytes: 10 * 1024 * 1024,
  requestTimeoutMs: 3000,
});

const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.goog',
  'fd00:ec2::254',
]);

function isPrivateOrLoopbackIp(host: string): boolean {
  const clean = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (clean === 'localhost' || clean.endsWith('.localhost')) return true;
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    if (parts[0] === 127 || parts[0] === 10 || parts[0] === 0) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    return false;
  }
  if (net.isIPv6(clean)) {
    if (clean === '::1' || clean === '::' || clean.startsWith('fc') || clean.startsWith('fd') || clean.startsWith('fe80')) {
      return true;
    }
    const mapped = clean.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
    if (mapped) return isPrivateOrLoopbackIp(mapped[1]);
  }
  return false;
}

function sanitizeUploadFilename(filename: string): string {
  const base = path.posix.basename(filename.replace(/\\/g, '/'));
  const cleaned = base.replace(/\.\.+/g, '_').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 128);
  return cleaned || 'audio_upload.bin';
}

function detectContainerMagic(bytes: Uint8Array): AudioIngestionInspectionResult['detectedContainer'] {
  if (bytes.byteLength >= 12) {
    const h0 = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    const h8 = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if ((h0 === 'RIFF' || h0 === 'RF64') && h8 === 'WAVE') return 'WAV';
  }
  if (bytes.byteLength >= 4) {
    const h0 = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    if (h0 === 'fLaC') return 'FLAC';
    if (h0 === 'OggS') return 'OGG';
    if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'WEBM';
    if (bytes.byteLength >= 8 && String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]) === 'ftyp') return 'M4A_AAC';
    if (h0.startsWith('ID3') || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) return 'MP3';
  }
  return null;
}

export class AudioIngestionAndUrlGuard {
  public static inspectUploadedAudio(params: {
    readonly filename: string;
    readonly bytes: Uint8Array;
    readonly declaredSampleRateHz: number;
    readonly declaredChannels: number;
    readonly declaredDurationSeconds: number;
    readonly limits?: { readonly maxUploadBytes?: number };
  }): AudioIngestionInspectionResult {
    const sanitizedFilename = sanitizeUploadFilename(params.filename);
    const sha256 = crypto.createHash('sha256').update(params.bytes).digest('hex');
    if (!Number.isFinite(params.declaredDurationSeconds)) {
      return {
        accepted: false,
        detectedContainer: null,
        sanitizedFilename,
        sampleRateHz: params.declaredSampleRateHz,
        channels: params.declaredChannels,
        durationSeconds: params.declaredDurationSeconds,
        decodedSampleCount: 0,
        byteSize: params.bytes.byteLength,
        sha256,
        rejectionCode: 'INVALID_DURATION_OR_DURATION_CAP',
        rejectionReason: 'Declared audio duration must be finite.',
      };
    }

    if (params.bytes.byteLength < 12) {
      return {
        accepted: false,
        detectedContainer: null,
        sanitizedFilename,
        sampleRateHz: params.declaredSampleRateHz,
        channels: params.declaredChannels,
        durationSeconds: params.declaredDurationSeconds,
        decodedSampleCount: 0,
        byteSize: params.bytes.byteLength,
        sha256,
        rejectionCode: 'EMPTY_OR_TRUNCATED_AUDIO',
        rejectionReason: 'Uploaded audio payload is shorter than minimum container header.',
      };
    }

    // Reject spoofed executables explicitly
    const isExe = (params.bytes[0] === 0x4d && params.bytes[1] === 0x5a) ||
      (params.bytes[0] === 0x7f && params.bytes[1] === 0x45 && params.bytes[2] === 0x4c && params.bytes[3] === 0x46);
    const detectedContainer = detectContainerMagic(params.bytes);
    if (isExe || !detectedContainer) {
      return {
        accepted: false,
        detectedContainer: null,
        sanitizedFilename,
        sampleRateHz: params.declaredSampleRateHz,
        channels: params.declaredChannels,
        durationSeconds: params.declaredDurationSeconds,
        decodedSampleCount: 0,
        byteSize: params.bytes.byteLength,
        sha256,
        rejectionCode: 'SPOOFED_OR_INVALID_CONTAINER_MAGIC',
        rejectionReason: 'Container magic bytes do not match any supported audio format.',
      };
    }

    const decodedSampleCount = Math.max(
      0,
      Math.round(params.declaredDurationSeconds * params.declaredSampleRateHz * params.declaredChannels),
    );
    const estimatedDecodedBytes = decodedSampleCount * 4;
    const expansionRatio = estimatedDecodedBytes / Math.max(1, params.bytes.byteLength);
    if (expansionRatio > 250) {
      return {
        accepted: false,
        detectedContainer,
        sanitizedFilename,
        sampleRateHz: params.declaredSampleRateHz,
        channels: params.declaredChannels,
        durationSeconds: params.declaredDurationSeconds,
        decodedSampleCount,
        byteSize: params.bytes.byteLength,
        sha256,
        rejectionCode: 'DECOMPRESSION_BOMB_DETECTED',
        rejectionReason: `Decompression expansion ratio (${expansionRatio.toFixed(0)}x) exceeds safety ceiling (250x).`,
      };
    }

    return {
      accepted: true,
      detectedContainer,
      sanitizedFilename,
      sampleRateHz: params.declaredSampleRateHz,
      channels: params.declaredChannels,
      durationSeconds: params.declaredDurationSeconds,
      decodedSampleCount,
      byteSize: params.bytes.byteLength,
      sha256,
      rejectionCode: null,
      rejectionReason: null,
    };
  }

  public static validateRemoteAudioFetchUrl(
    rawUrl: string,
    policy: RemoteUrlPolicy = DEFAULT_REMOTE_URL_POLICY,
  ): SsrfValidationDecision {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return {
        allowed: false,
        normalizedUrl: null,
        resolvedHost: null,
        blockedReasonCode: 'INVALID_URL',
        explanation: 'Malformed remote media URL.',
      };
    }

    const host = parsed.hostname.toLowerCase();
    if (BLOCKED_METADATA_HOSTS.has(host) || host.startsWith('169.254.')) {
      return {
        allowed: false,
        normalizedUrl: parsed.toString(),
        resolvedHost: host,
        blockedReasonCode: 'CLOUD_METADATA_ENDPOINT',
        explanation: 'Cloud instance metadata endpoints are unconditionally blocked.',
      };
    }

    if (isPrivateOrLoopbackIp(host)) {
      return {
        allowed: false,
        normalizedUrl: parsed.toString(),
        resolvedHost: host,
        blockedReasonCode: 'PRIVATE_OR_LOOPBACK_IP',
        explanation: 'Private, loopback, and link-local addresses are unconditionally blocked.',
      };
    }

    if (!policy.remoteFetchEnabled) {
      return {
        allowed: false,
        normalizedUrl: parsed.toString(),
        resolvedHost: host,
        blockedReasonCode: 'REMOTE_FETCH_DISABLED',
        explanation: 'Remote URL media fetching is disabled by tenant security policy.',
      };
    }

    if (policy.requireTls && parsed.protocol !== 'https:') {
      return {
        allowed: false,
        normalizedUrl: parsed.toString(),
        resolvedHost: host,
        blockedReasonCode: 'UNSUPPORTED_SCHEME',
        explanation: 'Remote URL media fetching requires HTTPS when requireTls=true.',
      };
    }

    const allowlisted = policy.allowedHostPatterns.some((pattern) => {
      const p = pattern.toLowerCase();
      if (p.startsWith('*.')) {
        const suffix = p.slice(1);
        return host.endsWith(suffix) && host.length > suffix.length;
      }
      return host === p;
    });

    if (!allowlisted) {
      return {
        allowed: false,
        normalizedUrl: parsed.toString(),
        resolvedHost: host,
        blockedReasonCode: 'HOSTNAME_NOT_ALLOWLISTED',
        explanation: `Host "${host}" does not match allowedHostPatterns.`,
      };
    }

    return {
      allowed: true,
      normalizedUrl: parsed.toString(),
      resolvedHost: host,
      blockedReasonCode: null,
      explanation: 'Remote media URL approved by tenant SSRF policy.',
    };
  }
}

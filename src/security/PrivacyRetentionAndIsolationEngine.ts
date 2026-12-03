import type {
  PrivacyRetentionPolicy,
  RemoteUrlPolicy,
} from './SpeechSecurityContracts';

export function sanitizeSecurityTelemetry(raw: string): string {
  return String(raw || '')
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, 'Bearer [REDACTED]')
    .replace(/avp_live_[A-Za-z0-9_-]+/g, 'avp_live_[REDACTED]')
    .replace(/(?:\/[A-Za-z0-9._-]+){2,}/g, '[REDACTED_PATH]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED_EMAIL]')
    .replace(/\b09\d{9}\b/g, '[REDACTED_PHONE]')
    .slice(0, 500);
}

export function createDefaultPrivacyRetentionPolicy(): PrivacyRetentionPolicy {
  return {
    rawAudioTtlDays: 7,
    intermediateChunksTtlHours: 2,
    rawTranscriptTtlDays: 30,
    redactedTranscriptTtlDays: 90,
    securityLogsTtlDays: 180,
    externalApiTransferAllowed: false,
    allowedResidencyRegion: 'LOCAL_ON_DEVICE',
  };
}

export function createDefaultRemoteUrlPolicy(): RemoteUrlPolicy {
  return {
    remoteFetchEnabled: false,
    allowedProtocols: [],
    blockPrivateCidrs: true,
  };
}

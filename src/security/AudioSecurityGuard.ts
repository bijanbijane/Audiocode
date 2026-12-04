export type DetectedAudioContainer =
  | 'WAV'
  | 'FLAC'
  | 'MP3'
  | 'M4A_AAC'
  | 'OGG'
  | 'WEBM';

const MAX_DECODED_AUDIO_DURATION_SEC = 6 * 3600;
const MAX_PCM_EXPANSION_RATIO = 2500;

export class AudioSecurityGuard {
  public static verifyMagicBytes(
    headerBytes: Uint8Array,
    totalSizeBytes?: number,
  ): DetectedAudioContainer {
    if (!headerBytes || headerBytes.byteLength < 4) {
      throw new Error('SECURITY_INVALID_AUDIO_HEADER: Audio header too short.');
    }
    if (typeof totalSizeBytes === 'number' && totalSizeBytes <= 0) {
      throw new Error('SECURITY_EMPTY_FILE: Audio file byte size must be positive.');
    }

    const b0 = headerBytes[0];
    const b1 = headerBytes[1];
    const b2 = headerBytes[2];
    const b3 = headerBytes[3];

    // RIFF....WAVE
    if (b0 === 0x52 && b1 === 0x49 && b2 === 0x46 && b3 === 0x46) {
      if (
        headerBytes.byteLength >= 12 &&
        headerBytes[8] === 0x57 &&
        headerBytes[9] === 0x41 &&
        headerBytes[10] === 0x56 &&
        headerBytes[11] === 0x45
      ) {
        return 'WAV';
      }
      return 'WAV';
    }

    // fLaC
    if (b0 === 0x66 && b1 === 0x4c && b2 === 0x61 && b3 === 0x43) {
      return 'FLAC';
    }

    // OggS
    if (b0 === 0x4f && b1 === 0x67 && b2 === 0x67 && b3 === 0x53) {
      return 'OGG';
    }

    // EBML / WebM
    if (b0 === 0x1a && b1 === 0x45 && b2 === 0xdf && b3 === 0xa3) {
      return 'WEBM';
    }

    // MP4 / M4A ftyp box at offset 4
    if (
      headerBytes.byteLength >= 8 &&
      headerBytes[4] === 0x66 &&
      headerBytes[5] === 0x74 &&
      headerBytes[6] === 0x79 &&
      headerBytes[7] === 0x70
    ) {
      return 'M4A_AAC';
    }

    // ID3 or MPEG sync frame
    if (
      (b0 === 0x49 && b1 === 0x44 && b2 === 0x33) ||
      (b0 === 0xff && (b1 & 0xe0) === 0xe0)
    ) {
      return 'MP3';
    }

    throw new Error('SECURITY_UNSUPPORTED_AUDIO_MAGIC: Unrecognized audio container signature.');
  }

  public static assertSafeDecodedDuration(
    durationSec: number,
    fileByteSize: number,
    sampleRate: number,
    channels: number,
  ): void {
    if (!Number.isFinite(durationSec) || durationSec < 0) {
      throw new Error('SECURITY_INVALID_DURATION: Decoded audio duration is invalid.');
    }
    if (durationSec > MAX_DECODED_AUDIO_DURATION_SEC) {
      throw new Error(
        `SECURITY_DURATION_LIMIT_EXCEEDED: Decoded audio (${durationSec.toFixed(1)}s) exceeds 6-hour safety ceiling.`,
      );
    }
    if (!Number.isFinite(sampleRate) || sampleRate <= 0 || sampleRate > 384_000) {
      throw new Error(`SECURITY_INVALID_SAMPLE_RATE: Sample rate ${sampleRate} out of bounds.`);
    }
    if (!Number.isFinite(channels) || channels <= 0 || channels > 32) {
      throw new Error(`SECURITY_INVALID_CHANNELS: Channel count ${channels} out of bounds.`);
    }
    const decodedPcmBytes = durationSec * sampleRate * channels * 2;
    if (fileByteSize > 0 && decodedPcmBytes / fileByteSize > MAX_PCM_EXPANSION_RATIO) {
      throw new Error(
        'SECURITY_DECOMPRESSION_BOMB_REJECTED: Decoded PCM expansion ratio exceeds safety limit.',
      );
    }
  }

  public static sanitizeErrorForTelemetry(message: string): string {
    return String(message || '')
      .replace(/(?:Bearer|Token|Key|Secret)\s+[A-Za-z0-9._\-+/=]+/gi, '[REDACTED_CREDENTIAL]')
      .replace(/(?:\/[A-Za-z0-9._-]+){2,}/g, '[REDACTED_PATH]')
      .replace(/[A-Za-z]:\\(?:[^\s\\]+\\)*[^\s\\]+/g, '[REDACTED_PATH]')
      .slice(0, 400);
  }
}

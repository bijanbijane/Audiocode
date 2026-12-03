export const MAX_PROJECT_AUDIO_FILE_BYTES = 512 * 1024 * 1024; // 512 MiB

export interface AudioFileValidationResult {
  valid: boolean;
  errorCode?: 'EMPTY_FILE' | 'TOO_LARGE' | 'UNSUPPORTED_FORMAT';
  messageFa?: string;
  messageEn?: string;
  errorFa?: string;
  errorEn?: string;
  detectedExtension: string;
  container?: string;
}

const ALLOWED_EXTENSIONS = new Set(['wav', 'mp3', 'ogg', 'webm', 'm4a', 'aac', 'flac']);

export function formatAudioByteSize(bytes: number, _locale?: 'fa' | 'en'): string {
  const safe = Math.max(0, Number.isFinite(bytes) ? bytes : 0);
  if (safe < 1024) return `${safe} B`;
  if (safe < 1024 * 1024) return `${(safe / 1024).toFixed(1)} KB`;
  if (safe < 1024 * 1024 * 1024) return `${(safe / (1024 * 1024)).toFixed(1)} MB`;
  return `${(safe / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function deriveDefaultProjectNameFromFile(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, '').trim();
  return base || 'پروژه صوتی جدید';
}

export async function validateBrowserAudioFile(
  file: File,
  maxBytes = MAX_PROJECT_AUDIO_FILE_BYTES,
): Promise<AudioFileValidationResult> {
  const ext = (file.name.split('.').pop() ?? '').toLowerCase();
  if (file.size <= 0) {
    const messageFa = 'فایل انتخاب‌شده خالی است.';
    const messageEn = 'Selected audio file is empty.';
    return {
      valid: false,
      errorCode: 'EMPTY_FILE',
      messageFa,
      messageEn,
      errorFa: messageFa,
      errorEn: messageEn,
      detectedExtension: ext,
    };
  }
  if (file.size > maxBytes) {
    const messageFa = `حجم فایل از حد مجاز (${formatAudioByteSize(maxBytes)}) بیشتر است.`;
    const messageEn = `File exceeds maximum size (${formatAudioByteSize(maxBytes)}).`;
    return {
      valid: false,
      errorCode: 'TOO_LARGE',
      messageFa,
      messageEn,
      errorFa: messageFa,
      errorEn: messageEn,
      detectedExtension: ext,
    };
  }
  if (!ALLOWED_EXTENSIONS.has(ext) && !file.type.startsWith('audio/')) {
    const messageFa = 'فرمت فایل صوتی پشتیبانی نمی‌شود.';
    const messageEn = 'Unsupported audio file format.';
    return {
      valid: false,
      errorCode: 'UNSUPPORTED_FORMAT',
      messageFa,
      messageEn,
      errorFa: messageFa,
      errorEn: messageEn,
      detectedExtension: ext,
    };
  }
  return {
    valid: true,
    detectedExtension: ext,
    container: (ext || 'audio').toUpperCase(),
  };
}

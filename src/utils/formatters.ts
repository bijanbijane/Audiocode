import { formatTimecode } from '../engine/timebase';
import type { RenderExportContainer, RenderExportEncoding } from '../audio-renderer';
import type { ExportDefaultFormat } from '../settings/settingsStore';

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

export function toPersianDigits(value: string | number): string {
  return String(value).replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)] ?? d);
}

export function formatNumberForLocale(
  value: number | string,
  options?: {
    persianDigits?: boolean;
    maximumFractionDigits?: number;
    minimumFractionDigits?: number;
  },
): string {
  let formatted: string;
  if (typeof value === 'number' && Number.isFinite(value)) {
    formatted =
      options?.maximumFractionDigits !== undefined || options?.minimumFractionDigits !== undefined
        ? value.toLocaleString('en-US', {
            useGrouping: false,
            maximumFractionDigits: options?.maximumFractionDigits,
            minimumFractionDigits: options?.minimumFractionDigits,
          })
        : String(value);
  } else {
    formatted = String(value);
  }
  return options?.persianDigits ? toPersianDigits(formatted) : formatted;
}

export function formatStudioTimecode(
  seconds: number,
  format: 'mm:ss.ms' | 'hh:mm:ss' = 'mm:ss.ms',
  persianDigits = false,
): string {
  const raw = formatTimecode(seconds, format);
  return persianDigits ? toPersianDigits(raw) : raw;
}

export function sanitizeExportFileName(projectTitle: string, prefix?: string): string {
  const base = `${prefix ? prefix.trim() + '_' : ''}${projectTitle || 'avapardaz-export'}`
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  return base || 'avapardaz-export';
}

export function mapExportDefaultFormatToRenderConfig(format: ExportDefaultFormat | string): {
  encoding: RenderExportEncoding;
  container: RenderExportContainer;
} {
  switch (format) {
    case 'WAV_PCM16':
    case 'wav-pcm16':
      return { encoding: 'pcm16', container: 'wav' };
    case 'WAV_PCM24':
    case 'wav-pcm24':
      return { encoding: 'pcm24', container: 'wav' };
    case 'RF64_FLOAT32':
      return { encoding: 'float32', container: 'rf64' };
    case 'WAV_FLOAT32':
    case 'wav-float32':
    default:
      return { encoding: 'float32', container: 'wav' };
  }
}

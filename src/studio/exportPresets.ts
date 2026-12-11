/**
 * R2 — Export modal preset-first catalog.
 * Selecting a preset maps to RenderExportModal encoding/container defaults.
 */
import type { RenderExportContainer, RenderExportEncoding } from '../audio-renderer';
import type { SampleRate } from '../contracts/timebase.contract';

export type ExportPresetId =
  | 'broadcast_wav16'
  | 'master_wav24'
  | 'archive_float32'
  | 'podcast_wav16_44k';

export interface ExportPresetDefinition {
  readonly id: ExportPresetId;
  readonly labelFa: string;
  readonly labelEn: string;
  readonly encoding: RenderExportEncoding;
  readonly container: RenderExportContainer;
  readonly sampleRateHint: SampleRate | null;
  readonly descriptionFa: string;
  readonly descriptionEn: string;
}

export const DEFAULT_EXPORT_PRESET_ID: ExportPresetId = 'broadcast_wav16';

export const EXPORT_PRESETS: readonly ExportPresetDefinition[] = [
  {
    id: 'broadcast_wav16',
    labelFa: 'پخش · WAV 16-bit',
    labelEn: 'Broadcast · WAV 16-bit',
    encoding: 'pcm16',
    container: 'wav',
    sampleRateHint: null,
    descriptionFa: 'پیش‌فرض ایمن برای اکثر خروجی‌ها',
    descriptionEn: 'Safe default for most deliveries',
  },
  {
    id: 'master_wav24',
    labelFa: 'مسترینگ · WAV 24-bit',
    labelEn: 'Mastering · WAV 24-bit',
    encoding: 'pcm24',
    container: 'wav',
    sampleRateHint: null,
    descriptionFa: 'کیفیت بالاتر برای تدوین حرفه‌ای',
    descriptionEn: 'Higher fidelity for professional edit',
  },
  {
    id: 'archive_float32',
    labelFa: 'آرشیو · Float 32',
    labelEn: 'Archive · Float 32',
    encoding: 'float32',
    container: 'wav',
    sampleRateHint: null,
    descriptionFa: 'محدوده دینامیک کامل',
    descriptionEn: 'Full dynamic range archive',
  },
  {
    id: 'podcast_wav16_44k',
    labelFa: 'پادکست · 44.1 kHz',
    labelEn: 'Podcast · 44.1 kHz',
    encoding: 'pcm16',
    container: 'wav',
    sampleRateHint: 44100,
    descriptionFa: 'نرخ نمونه‌برداری استاندارد پخش',
    descriptionEn: 'CD / broadcast sample rate',
  },
] as const;

export function getExportPreset(id: ExportPresetId): ExportPresetDefinition {
  return EXPORT_PRESETS.find((p) => p.id === id) ?? EXPORT_PRESETS[0];
}

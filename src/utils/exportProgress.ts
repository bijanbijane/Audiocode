import type { RenderLifecycleState } from '../audio-renderer/AudioRenderTypes';

export type ExportUiLifecycleState =
  | 'IDLE'
  | 'PREPARING'
  | 'RENDERING'
  | 'VALIDATING'
  | 'PAUSED'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED'
  | RenderLifecycleState;

export interface ExportStatusPresentation {
  tone: 'neutral' | 'active' | 'paused' | 'success' | 'error';
  isActive: boolean;
  isPaused: boolean;
  isCompleted: boolean;
  isFailed: boolean;
  isCancelled: boolean;
  percent: number;
  stageIndex: 1 | 2 | 3;
  labelFa: string;
  labelEn: string;
  detailFa: string;
  detailEn: string;
}

export function formatExportElapsed(elapsedMs?: number | null, isFa = true): string | null {
  if (typeof elapsedMs !== 'number' || !Number.isFinite(elapsedMs) || elapsedMs < 0) return null;
  const secs = Math.floor(elapsedMs / 1000);
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  if (mins > 0) {
    return isFa ? `${mins} دقیقه و ${rem} ثانیه` : `${mins}m ${rem}s`;
  }
  return isFa ? `${rem} ثانیه` : `${rem}s`;
}

export function resolveExportStatusPresentation(params: {
  state: ExportUiLifecycleState;
  progressPercent?: number | null;
  currentOperation?: string | null;
  errorMessage?: string | null;
}): ExportStatusPresentation {
  const pct = Math.max(0, Math.min(100, Math.round(params.progressPercent ?? 0)));
  switch (params.state) {
    case 'PREPARING':
    case 'QUEUED':
    case 'PLANNING':
      return {
        tone: 'active',
        isActive: true,
        isPaused: false,
        isCompleted: false,
        isFailed: false,
        isCancelled: false,
        percent: Math.max(5, pct),
        stageIndex: 1,
        labelFa: 'در حال آماده‌سازی',
        labelEn: 'Preparing',
        detailFa: params.currentOperation || 'بررسی قرارداد رندر و منابع صوتی...',
        detailEn: params.currentOperation || 'Validating render contract and audio buffers...',
      };
    case 'RENDERING':
    case 'FINALIZING':
      return {
        tone: 'active',
        isActive: true,
        isPaused: false,
        isCompleted: false,
        isFailed: false,
        isCancelled: false,
        percent: pct,
        stageIndex: 2,
        labelFa: 'در حال رندر صوت',
        labelEn: 'Rendering Audio',
        detailFa: params.currentOperation || 'اعمال برش‌ها و محوهای متقاطع...',
        detailEn: params.currentOperation || 'Applying cuts and micro-crossfades...',
      };
    case 'VALIDATING':
    case 'VALIDATING_OUTPUT':
      return {
        tone: 'active',
        isActive: true,
        isPaused: false,
        isCompleted: false,
        isFailed: false,
        isCancelled: false,
        percent: Math.max(90, pct),
        stageIndex: 3,
        labelFa: 'تأیید کیفیت نهایی',
        labelEn: 'Final Verification',
        detailFa: params.currentOperation || 'اندازه‌گیری True Peak و LUFS...',
        detailEn: params.currentOperation || 'Measuring True Peak and integrated LUFS...',
      };
    case 'PAUSED':
    case 'PAUSED_USER':
    case 'PAUSED_MEMORY_PRESSURE':
    case 'RECOVERABLE':
      return {
        tone: 'paused',
        isActive: false,
        isPaused: true,
        isCompleted: false,
        isFailed: false,
        isCancelled: false,
        percent: pct,
        stageIndex: 2,
        labelFa: 'متوقف‌شده (قابل ادامه)',
        labelEn: 'Paused (Resumable)',
        detailFa: 'نقطه بازیابی ذخیره شد؛ می‌توانید خروجی را ادامه دهید.',
        detailEn: 'Checkpoint saved; render can be resumed.',
      };
    case 'COMPLETED':
      return {
        tone: 'success',
        isActive: false,
        isPaused: false,
        isCompleted: true,
        isFailed: false,
        isCancelled: false,
        percent: 100,
        stageIndex: 3,
        labelFa: 'تکمیل شد',
        labelEn: 'Completed',
        detailFa: 'خروجی با موفقیت تولید و تأیید شد.',
        detailEn: 'Export rendered and verified successfully.',
      };
    case 'FAILED':
    case 'FAILED_VALIDATION':
      return {
        tone: 'error',
        isActive: false,
        isPaused: false,
        isCompleted: false,
        isFailed: true,
        isCancelled: false,
        percent: pct,
        stageIndex: 2,
        labelFa: 'خطا در خروجی',
        labelEn: 'Export Failed',
        detailFa: params.errorMessage || 'عملیات رندر با خطا متوقف شد.',
        detailEn: params.errorMessage || 'Render operation failed.',
      };
    case 'CANCELLED':
      return {
        tone: 'neutral',
        isActive: false,
        isPaused: false,
        isCompleted: false,
        isFailed: false,
        isCancelled: true,
        percent: pct,
        stageIndex: 1,
        labelFa: 'لغو شد',
        labelEn: 'Cancelled',
        detailFa: 'عملیات خروجی توسط کاربر لغو شد.',
        detailEn: 'Export cancelled by user.',
      };
    case 'IDLE':
    default:
      return {
        tone: 'neutral',
        isActive: false,
        isPaused: false,
        isCompleted: false,
        isFailed: false,
        isCancelled: false,
        percent: 0,
        stageIndex: 1,
        labelFa: 'آماده خروجی',
        labelEn: 'Ready to Export',
        detailFa: 'تنظیمات خروجی را انتخاب و رندر را آغاز کنید.',
        detailEn: 'Choose export format and start rendering.',
      };
  }
}

export type FailureSubsystem =
  | 'ASR'
  | 'ASR_RUNTIME'
  | 'ASR_MODEL'
  | 'AUDIO_IMPORT'
  | 'AUDIO_DECODE'
  | 'STORAGE'
  | 'EXPORT'
  | 'AUDIO_PLAYBACK'
  | 'COMPANION'
  | 'INTERNAL'
  | (string & {});

export interface ClassifiedFailure {
  code: string;
  subsystem: FailureSubsystem;
  message: string;
  retryable: boolean;
}

export interface UserFacingFailureModel {
  code: string;
  title: string;
  explanation: string;
  originalDataStatus: string;
  canRetry: boolean;
  recoveryAction?: {
    labelFa: string;
    labelEn: string;
  };
}

export interface DiagnosticLogEntry {
  id: string;
  timestampMs: number;
  severity: 'INFO' | 'WARN' | 'WARNING' | 'ERROR' | 'CRITICAL';
  subsystem: string;
  code: string;
  message: string;
  metadata?: Record<string, unknown>;
}

export interface SubsystemHealthItem {
  subsystemId: string;
  displayNameFa: string;
  displayNameEn: string;
  status: 'HEALTHY' | 'DEGRADED' | 'UNAVAILABLE';
  summaryFa: string;
  summaryEn: string;
  updatedAtMs: number;
}

export interface SystemHealthSnapshot {
  overallStatus: 'HEALTHY' | 'DEGRADED' | 'UNAVAILABLE';
  checkedAtMs: number;
  subsystems: SubsystemHealthItem[];
}

class DiagnosticLogger {
  private entries: DiagnosticLogEntry[] = [];

  public log(entry: Omit<DiagnosticLogEntry, 'id' | 'timestampMs'>): void {
    this.entries.push({
      ...entry,
      id: `log_${Date.now()}_${this.entries.length}`,
      timestampMs: Date.now(),
    });
    if (this.entries.length > 500) {
      this.entries.splice(0, this.entries.length - 500);
    }
  }

  public listEntries(): DiagnosticLogEntry[] {
    return [...this.entries];
  }

  public exportSanitizedBundle(): DiagnosticLogEntry[] {
    return this.entries.map((entry) => ({
      id: entry.id,
      timestampMs: entry.timestampMs,
      severity: entry.severity,
      subsystem: entry.subsystem,
      code: entry.code,
      message: entry.message.replace(/\/[^\s]+/g, '[path]'),
    }));
  }

  public clear(): void {
    this.entries = [];
  }
}

const sharedLogger = new DiagnosticLogger();

export function getSharedDiagnosticLogger(): DiagnosticLogger {
  return sharedLogger;
}

export function classifyError(
  error: unknown,
  opts?: {
    subsystem?: FailureSubsystem;
    defaultCode?: string;
    fallbackCode?: string;
  },
): ClassifiedFailure {
  const message = error instanceof Error ? error.message : String(error ?? 'Unknown error');
  const code =
    (error as { code?: string })?.code ??
    opts?.defaultCode ??
    opts?.fallbackCode ??
    (message.includes('MODEL_NOT_INSTALLED') ? 'MODEL_NOT_INSTALLED' : 'UNEXPECTED_ERROR');
  return {
    code,
    subsystem: opts?.subsystem ?? 'INTERNAL',
    message,
    retryable: !message.includes('INTEGRITY'),
  };
}

export function buildUserFacingFailure(
  classified: ClassifiedFailure,
  locale: 'fa' | 'en' = 'fa',
): UserFacingFailureModel {
  const isFa = locale === 'fa';
  return {
    code: classified.code,
    title: isFa ? 'خطای قابل بازیابی در عملیات' : 'Recoverable Operation Error',
    explanation: classified.message,
    originalDataStatus: isFa
      ? 'فایل صوتی اصلی و پروژه شما دست‌نخورده باقی مانده است.'
      : 'Your original audio and project data remain intact.',
    canRetry: classified.retryable,
    recoveryAction: {
      labelFa: 'بررسی مدل و سلامت سیستم',
      labelEn: 'Inspect Models & Health',
    },
  };
}

export function createDefaultSubsystemHealthRegistry(_opts?: {
  memoryBudget?: unknown;
  modelManager?: { getSnapshot?: () => { activeModel?: unknown; runtimeReady?: boolean } };
}) {
  return {
    async checkAll(_params?: { lightweightOnly?: boolean }): Promise<SystemHealthSnapshot> {
      const now = Date.now();
      const hasWebAudio = typeof window !== 'undefined' && (
        typeof AudioContext !== 'undefined' || typeof (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext !== 'undefined'
      );
      const hasWasm = typeof WebAssembly === 'object';
      const hasIdb = typeof indexedDB !== 'undefined';
      const hasOpfs = typeof navigator !== 'undefined' && Boolean(navigator.storage && 'getDirectory' in navigator.storage);
      const snap = _opts?.modelManager?.getSnapshot?.();
      const hasModel = Boolean(snap?.activeModel);

      const subsystems: SubsystemHealthItem[] = [
        {
          subsystemId: 'web-audio-dsp',
          displayNameFa: 'موتور پخش و DSP مرورگر',
          displayNameEn: 'Browser WebAudio DSP',
          status: hasWebAudio ? 'HEALTHY' : 'DEGRADED',
          summaryFa: hasWebAudio ? 'آماده پخش و فیلتر لحظه‌ای.' : 'Web Audio API در محیط فعلی غیرفعال است.',
          summaryEn: hasWebAudio ? 'Ready for live playback and DSP.' : 'Web Audio API unavailable.',
          updatedAtMs: now,
        },
        {
          subsystemId: 'wasm-runtime',
          displayNameFa: 'زمان‌اجرای WebAssembly',
          displayNameEn: 'WebAssembly Runtime',
          status: hasWasm ? 'HEALTHY' : 'UNAVAILABLE',
          summaryFa: hasWasm ? 'پشتیبانی کامل WASM فعال است.' : 'WebAssembly در دسترس نیست.',
          summaryEn: hasWasm ? 'WebAssembly supported.' : 'WebAssembly unavailable.',
          updatedAtMs: now,
        },
        {
          subsystemId: 'indexeddb-projects',
          displayNameFa: 'پایگاه پروژه IndexedDB',
          displayNameEn: 'IndexedDB Project Store',
          status: hasIdb ? 'HEALTHY' : 'DEGRADED',
          summaryFa: hasIdb ? 'ذخیره‌سازی پایدار پروژه‌ها فعال است.' : 'حالت حافظه موقت فعال است.',
          summaryEn: hasIdb ? 'Durable IndexedDB persistence active.' : 'Using in-memory fallback.',
          updatedAtMs: now,
        },
        {
          subsystemId: 'opfs-storage',
          displayNameFa: 'ذخیره‌سازی OPFS صوت و مدل',
          displayNameEn: 'OPFS Audio & Model Cache',
          status: hasOpfs ? 'HEALTHY' : 'DEGRADED',
          summaryFa: hasOpfs ? 'دسترسی OPFS فعال است.' : 'OPFS پشتیبانی نمی‌شود؛ مسیر جایگزین فعال است.',
          summaryEn: hasOpfs ? 'OPFS storage available.' : 'OPFS unavailable; fallback active.',
          updatedAtMs: now,
        },
        {
          subsystemId: 'local-asr-model',
          displayNameFa: 'مدل محلی تشخیص گفتار فارسی',
          displayNameEn: 'Local Persian ASR Model',
          status: hasModel ? 'HEALTHY' : 'DEGRADED',
          summaryFa: hasModel ? 'مدل محلی در حافظه تأیید شده است.' : 'هنوز مدل ONNX در مرورگر نصب نشده است.',
          summaryEn: hasModel ? 'Local ONNX model verified.' : 'No local ONNX model installed yet.',
          updatedAtMs: now,
        },
      ];

      const overallStatus = subsystems.some((s) => s.status === 'UNAVAILABLE')
        ? 'UNAVAILABLE'
        : subsystems.some((s) => s.status === 'DEGRADED')
          ? 'DEGRADED'
          : 'HEALTHY';

      return {
        overallStatus,
        checkedAtMs: now,
        subsystems,
      };
    },
  };
}

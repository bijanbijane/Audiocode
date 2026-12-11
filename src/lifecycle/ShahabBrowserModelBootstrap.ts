/**
 * Product-shell SHAHAB browser model bootstrap.
 *
 * On Studio shell load: check OPFS for a verified Shenava-Roryh INT8 model,
 * request persistent storage, and if missing start a single background install
 * via BrowserPersianModelInstaller (no parallel downloader).
 *
 * UI engine label: «موتور شهاب» — underlying model IDs / ONNX metadata stay unchanged.
 */

import type { LocalModelLifecycleManager } from './LocalModelLifecycleManager';
import {
  installShenavaRizehInBrowser,
  type BrowserModelInstallStage,
  type BrowserPersianModelInstallResult,
} from './BrowserPersianModelInstaller';
import {
  BROWSER_MODEL_PROVIDER_PREREQUISITE_CODE,
  isLocalModelProviderUnavailable,
} from './BrowserModelProviderPrerequisite';

export type ShahabBrowserPrepState =
  | 'CHECKING'
  | 'NOT_INSTALLED'
  | 'DOWNLOADING'
  | 'VERIFYING'
  | 'READY'
  | 'DEGRADED'
  | 'FAILED'
  | 'STORAGE_UNAVAILABLE'
  | 'UNSUPPORTED_BROWSER';

export interface ShahabBrowserPrepSnapshot {
  readonly state: ShahabBrowserPrepState;
  readonly progressPct: number | null;
  readonly bytesReceived: number | null;
  readonly bytesTotal: number | null;
  /** navigator.storage.persist() outcome — independent of OPFS usability (WASM-F004). */
  readonly persistGranted: boolean | null;
  /** True when OPFS getDirectory is available; false when unsupported/unavailable. */
  readonly opfsAvailable: boolean | null;
  readonly modelId: string | null;
  readonly modelVersion: string | null;
  readonly errorCode: string | null;
  readonly messageFa: string;
  readonly messageEn: string;
  readonly stage: BrowserModelInstallStage | null;
}

export interface ShahabBrowserModelBootstrapOptions {
  readonly modelManager: LocalModelLifecycleManager;
  readonly fetchFn?: typeof fetch;
  readonly prepareEndpoint?: string;
  /** Injected for tests — defaults to navigator.storage.persist when available. */
  readonly requestPersist?: () => Promise<boolean>;
  /** Injected for tests — defaults to detecting OPFS getDirectory. */
  readonly detectStorage?: () => 'OPFS' | 'UNSUPPORTED' | 'UNAVAILABLE';
  readonly onSnapshot?: (snap: ShahabBrowserPrepSnapshot) => void;
  readonly installFn?: typeof installShenavaRizehInBrowser;
}

const DEFAULT_TOTAL_BYTES = Math.round(36.43 * 1024 * 1024);

function detectBrowserStorage(): 'OPFS' | 'UNSUPPORTED' | 'UNAVAILABLE' {
  if (typeof navigator === 'undefined') return 'UNSUPPORTED';
  const storage = navigator.storage;
  if (!storage || typeof storage.getDirectory !== 'function') {
    return 'UNSUPPORTED';
  }
  return 'OPFS';
}

async function defaultRequestPersist(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) {
    return false;
  }
  try {
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

function messageForState(
  state: ShahabBrowserPrepState,
  extras?: {
    readonly progressPct?: number | null;
    readonly persistGranted?: boolean | null;
    readonly errorCode?: string | null;
    readonly modelId?: string | null;
  },
): { readonly messageFa: string; readonly messageEn: string } {
  switch (state) {
    case 'CHECKING':
      return {
        messageFa: 'در حال بررسی آمادگی موتور شهاب…',
        messageEn: 'Checking SHAHAB engine readiness…',
      };
    case 'NOT_INSTALLED':
      return {
        messageFa: 'مدل موتور شهاب هنوز نصب نشده است.',
        messageEn: 'SHAHAB browser model is not installed yet.',
      };
    case 'DOWNLOADING': {
      const pct = extras?.progressPct;
      const pctLabel =
        typeof pct === 'number' && Number.isFinite(pct) ? ` (${Math.max(0, Math.min(100, Math.round(pct)))}٪)` : '';
      return {
        messageFa: `در حال آماده‌سازی موتور شهاب در پس‌زمینه${pctLabel}…`,
        messageEn: `Preparing SHAHAB engine in the background${pctLabel}…`,
      };
    }
    case 'VERIFYING':
      return {
        messageFa: 'در حال راستی‌آزمایی یکپارچگی مدل موتور شهاب…',
        messageEn: 'Verifying SHAHAB model integrity…',
      };
    case 'READY':
      return {
        messageFa: extras?.modelId
          ? `مدل مرورگر شهاب (ONNX/WASM) آماده است (${extras.modelId}). سرویس HTTP محلی جداگانه است.`
          : 'مدل مرورگر شهاب (ONNX/WASM) آماده است. سرویس HTTP محلی جداگانه است.',
        messageEn: extras?.modelId
          ? `SHAHAB browser model (ONNX/WASM) ready (${extras.modelId}). Local HTTP runtime is separate.`
          : 'SHAHAB browser model (ONNX/WASM) ready. Local HTTP runtime is separate.',
      };
    case 'DEGRADED':
      // WASM-F004: persist denial is not OPFS failure — model remains usable this session.
      return {
        messageFa:
          extras?.persistGranted === false
            ? 'مدل مرورگر شهاب (ONNX/WASM) آماده است؛ مجوز ذخیره‌سازی پایدار مرورگر داده نشد (OPFS در این نشست قابل استفاده است).'
            : 'مدل مرورگر شهاب (ONNX/WASM) آماده است (حالت تنزل‌یافته).',
        messageEn:
          extras?.persistGranted === false
            ? 'SHAHAB browser model (ONNX/WASM) ready; persistent-storage permission not granted (OPFS remains usable this session).'
            : 'SHAHAB browser model (ONNX/WASM) ready (degraded).',
      };
    case 'FAILED':
      return {
        messageFa:
          extras?.errorCode === BROWSER_MODEL_PROVIDER_PREREQUISITE_CODE
            ? 'نصب اولیه مدل مرورگر به سرویس محلی Express نیاز دارد. استنباط پس از نصب تأییدشده همچنان محلی است.'
            : 'آماده‌سازی موتور شهاب ناموفق بود.',
        messageEn:
          extras?.errorCode === BROWSER_MODEL_PROVIDER_PREREQUISITE_CODE
            ? 'Browser first-run model install requires the local Express model provider. Inference after a verified OPFS install remains local-only.'
            : 'SHAHAB engine preparation failed.',
      };
    case 'STORAGE_UNAVAILABLE':
      return {
        messageFa: 'حافظه محلی مرورگر برای مدل موتور شهاب در دسترس نیست.',
        messageEn: 'Browser storage is unavailable for the SHAHAB model.',
      };
    case 'UNSUPPORTED_BROWSER':
      return {
        messageFa: 'این مرورگر از ذخیره‌سازی OPFS برای موتور شهاب پشتیبانی نمی‌کند.',
        messageEn: 'This browser does not support OPFS storage required by SHAHAB.',
      };
    default:
      return { messageFa: 'وضعیت موتور شهاب نامشخص است.', messageEn: 'SHAHAB status unknown.' };
  }
}

function mapInstallStageToPrepState(stage: BrowserModelInstallStage): ShahabBrowserPrepState {
  if (stage === 'VERIFYING_TOKENS') return 'VERIFYING';
  if (stage === 'COMPLETED') return 'READY';
  return 'DOWNLOADING';
}

function normalizeInstallErrorCode(code: string | null | undefined): string | null {
  if (!code) return null;
  if (
    code === 'MODEL_STORAGE_QUOTA_EXCEEDED' ||
    code === 'STORAGE_QUOTA_EXCEEDED' ||
    /quota/i.test(code)
  ) {
    return 'STORAGE_QUOTA_EXCEEDED';
  }
  return code;
}

export function createInitialShahabBrowserPrepSnapshot(): ShahabBrowserPrepSnapshot {
  const msgs = messageForState('CHECKING');
  return {
    state: 'CHECKING',
    progressPct: null,
    bytesReceived: null,
    bytesTotal: null,
    persistGranted: null,
    opfsAvailable: null,
    modelId: null,
    modelVersion: null,
    errorCode: null,
    messageFa: msgs.messageFa,
    messageEn: msgs.messageEn,
    stage: null,
  };
}

export function isShahabBrowserPrepRunnable(state: ShahabBrowserPrepState): boolean {
  return state === 'READY' || state === 'DEGRADED';
}

export class ShahabBrowserModelBootstrap {
  private readonly options: ShahabBrowserModelBootstrapOptions;
  private snapshot: ShahabBrowserPrepSnapshot = createInitialShahabBrowserPrepSnapshot();
  private inFlight: Promise<void> | null = null;
  private abortController: AbortController | null = null;
  private started = false;

  constructor(options: ShahabBrowserModelBootstrapOptions) {
    this.options = options;
  }

  getSnapshot(): ShahabBrowserPrepSnapshot {
    return this.snapshot;
  }

  /** True while a background install/check is outstanding. */
  isBusy(): boolean {
    return this.inFlight !== null;
  }

  private emit(partial: Partial<ShahabBrowserPrepSnapshot> & { readonly state: ShahabBrowserPrepState }): void {
    const msgs = messageForState(partial.state, {
      progressPct: partial.progressPct ?? this.snapshot.progressPct,
      persistGranted: partial.persistGranted ?? this.snapshot.persistGranted,
      errorCode: partial.errorCode ?? this.snapshot.errorCode,
      modelId: partial.modelId ?? this.snapshot.modelId,
    });
    this.snapshot = {
      ...this.snapshot,
      ...partial,
      messageFa: partial.messageFa ?? msgs.messageFa,
      messageEn: partial.messageEn ?? msgs.messageEn,
    };
    this.options.onSnapshot?.(this.snapshot);
  }

  /**
   * Idempotent shell-load entry: check OPFS → READY / DEGRADED, or start one background install.
   * Safe to call multiple times; concurrent calls share the same promise.
   */
  startBackgroundPrep(): Promise<void> {
    if (this.inFlight) return this.inFlight;
    this.started = true;
    this.inFlight = this.runPrep().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  /** Explicit retry after FAILED / NOT_INSTALLED (Advanced / CTA gate). */
  retryPrep(): Promise<void> {
    if (this.inFlight) return this.inFlight;
    this.abortController?.abort();
    this.abortController = null;
    return this.startBackgroundPrep();
  }

  dispose(): void {
    this.abortController?.abort();
    this.abortController = null;
  }

  private async runPrep(): Promise<void> {
    this.emit({
      state: 'CHECKING',
      progressPct: null,
      errorCode: null,
      stage: null,
      opfsAvailable: null,
      persistGranted: null,
    });

    const storageKind = (this.options.detectStorage ?? detectBrowserStorage)();
    if (storageKind === 'UNSUPPORTED') {
      this.emit({
        state: 'UNSUPPORTED_BROWSER',
        errorCode: 'UNSUPPORTED_BROWSER',
        opfsAvailable: false,
      });
      return;
    }
    if (storageKind === 'UNAVAILABLE') {
      this.emit({
        state: 'STORAGE_UNAVAILABLE',
        errorCode: 'STORAGE_UNAVAILABLE',
        opfsAvailable: false,
      });
      return;
    }

    const opfsAvailable = true;
    const requestPersist = this.options.requestPersist ?? defaultRequestPersist;
    let persistGranted: boolean | null = null;
    try {
      persistGranted = await requestPersist();
    } catch {
      persistGranted = false;
    }

    const manager = this.options.modelManager;
    try {
      if (!manager.getSnapshot().initialized) {
        await manager.initialize();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.emit({
        state: 'STORAGE_UNAVAILABLE',
        persistGranted,
        opfsAvailable,
        errorCode: 'STORAGE_UNAVAILABLE',
        messageFa: 'راه‌اندازی حافظه مدل محلی ناموفق بود.',
        messageEn: msg,
      });
      return;
    }

    const snap = manager.getSnapshot();
    if (snap.activeModel && snap.state !== 'INTEGRITY_FAILURE') {
      const readyState: ShahabBrowserPrepState = persistGranted === false ? 'DEGRADED' : 'READY';
      this.emit({
        state: readyState,
        persistGranted,
        opfsAvailable,
        progressPct: 100,
        modelId: snap.activeModel.modelId,
        modelVersion: snap.activeModel.version,
        // Diagnostic only — does not block inference (isShahabBrowserPrepRunnable includes DEGRADED).
        errorCode: persistGranted === false ? 'STORAGE_PERSISTENCE_NOT_GRANTED' : null,
        bytesTotal: snap.activeModel.fileSizeBytes,
        bytesReceived: snap.activeModel.fileSizeBytes,
      });
      return;
    }

    if (snap.state === 'INTEGRITY_FAILURE' || snap.partialDownload) {
      // Safe repair path: re-download; never claim READY on partial/hash-fail.
      this.emit({
        state: 'NOT_INSTALLED',
        persistGranted,
        opfsAvailable,
        errorCode: snap.lastErrorCode ?? 'INTEGRITY_FAILURE',
        modelId: null,
        modelVersion: null,
      });
    } else {
      this.emit({
        state: 'NOT_INSTALLED',
        persistGranted,
        opfsAvailable,
        modelId: null,
        modelVersion: null,
      });
    }

    this.abortController?.abort();
    this.abortController = new AbortController();
    const signal = this.abortController.signal;

    this.emit({
      state: 'DOWNLOADING',
      persistGranted,
      opfsAvailable,
      progressPct: 0,
      bytesReceived: 0,
      bytesTotal: DEFAULT_TOTAL_BYTES,
      stage: 'PREPARING',
      errorCode: null,
    });

    const install = this.options.installFn ?? installShenavaRizehInBrowser;
    let result: BrowserPersianModelInstallResult;
    try {
      result = await install({
        modelManager: manager,
        fetchFn: this.options.fetchFn,
        prepareEndpoint: this.options.prepareEndpoint,
        abortSignal: signal,
        onProgress: (percent, stage) => {
          const prepState = mapInstallStageToPrepState(stage);
          const pct = Math.max(0, Math.min(100, Math.round(percent)));
          const total = DEFAULT_TOTAL_BYTES;
          this.emit({
            state: prepState === 'READY' ? 'VERIFYING' : prepState,
            persistGranted,
            opfsAvailable,
            progressPct: pct,
            bytesReceived: Math.round((pct / 100) * total),
            bytesTotal: total,
            stage,
            errorCode: null,
          });
        },
      });
    } catch (err) {
      if (signal.aborted) {
        this.emit({
          state: 'NOT_INSTALLED',
          persistGranted,
          opfsAvailable,
          progressPct: null,
          errorCode: 'ABORTED',
          stage: null,
        });
        return;
      }
      const provider = isLocalModelProviderUnavailable(err);
      const rawCode = provider
        ? BROWSER_MODEL_PROVIDER_PREREQUISITE_CODE
        : err instanceof Error
          ? err.name || 'INSTALL_FAILED'
          : 'INSTALL_FAILED';
      this.emit({
        state: 'FAILED',
        persistGranted,
        opfsAvailable,
        progressPct: null,
        stage: null,
        errorCode: normalizeInstallErrorCode(rawCode) ?? rawCode,
        messageEn: err instanceof Error ? err.message : String(err),
      });
      return;
    }

    if (!result.ok) {
      const provider =
        result.errorCode === BROWSER_MODEL_PROVIDER_PREREQUISITE_CODE ||
        isLocalModelProviderUnavailable({ code: result.errorCode });
      const rawCode = provider
        ? BROWSER_MODEL_PROVIDER_PREREQUISITE_CODE
        : result.errorCode ?? 'INSTALL_FAILED';
      this.emit({
        state: 'FAILED',
        persistGranted,
        opfsAvailable,
        progressPct: null,
        stage: null,
        errorCode: normalizeInstallErrorCode(rawCode) ?? rawCode,
        messageFa: result.errorMessageFa ?? messageForState('FAILED').messageFa,
        messageEn: result.errorMessageEn ?? result.errorMessageFa ?? 'Install failed.',
        modelId: result.modelId ?? null,
        modelVersion: result.modelVersion ?? null,
      });
      return;
    }

    const post = manager.getSnapshot();
    if (!post.activeModel) {
      this.emit({
        state: 'FAILED',
        persistGranted,
        opfsAvailable,
        errorCode: 'INSTALL_NO_ACTIVE_MODEL',
        stage: null,
        progressPct: null,
      });
      return;
    }

    const readyState: ShahabBrowserPrepState = persistGranted === false ? 'DEGRADED' : 'READY';
    this.emit({
      state: readyState,
      persistGranted,
      opfsAvailable,
      progressPct: 100,
      bytesReceived: post.activeModel.fileSizeBytes,
      bytesTotal: post.activeModel.fileSizeBytes,
      modelId: result.modelId ?? post.activeModel.modelId,
      modelVersion: result.modelVersion ?? post.activeModel.version,
      errorCode: persistGranted === false ? 'STORAGE_PERSISTENCE_NOT_GRANTED' : null,
      stage: 'COMPLETED',
    });
  }

  /** Test helper: whether startBackgroundPrep has been invoked at least once. */
  hasStarted(): boolean {
    return this.started;
  }
}

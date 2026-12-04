import type {
  AsrProgressEvent,
  AvapardazTranscriptResult,
  LocalAsrRuntimeAdapter,
  LocalAsrRuntimeTarget,
} from '../asr-core/UnifiedLocalAsrRuntime';
import { AsrRuntimeError } from '../asr-core/UnifiedLocalAsrRuntime';
import type { PersianWordToken } from '../contracts/v1_2';
import { secondsToFlicks } from '../engine/timebase';
import type { LocalModelLifecycleManager } from '../lifecycle/LocalModelLifecycleManager';

export type LocalAsrExecutionPreference =
  | 'AUTO_LOCAL'
  | 'BROWSER_ONLY'
  | 'NATIVE_COMPANION_ONLY';

const CTC_VOCAB_STORAGE_PREFIX = 'avapardaz:ctc-vocab:';
const ctcVocabMemoryStore = new Map<string, string[]>();

function vocabKey(modelId: string, version: string): string {
  return `${modelId}@${version}`;
}

export function loadModelCtcVocabulary(modelId: string, version: string): string[] {
  const key = vocabKey(modelId, version);
  const mem = ctcVocabMemoryStore.get(key);
  if (mem) return [...mem];
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const raw = window.localStorage.getItem(`${CTC_VOCAB_STORAGE_PREFIX}${key}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.filter((v): v is string => typeof v === 'string');
        }
      }
    } catch {
      // ignore
    }
  }
  return [];
}

export function saveModelCtcVocabulary(
  modelId: string,
  version: string,
  rawText: string,
): { readonly ok: boolean; readonly tokenCount: number; readonly error?: string } {
  const tokens = rawText
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/)[0] || '')
    .filter(Boolean);

  if (tokens.length === 0) {
    return { ok: false, tokenCount: 0, error: 'Vocabulary list cannot be empty.' };
  }

  const key = vocabKey(modelId, version);
  ctcVocabMemoryStore.set(key, tokens);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(`${CTC_VOCAB_STORAGE_PREFIX}${key}`, JSON.stringify(tokens));
    } catch {
      // ignore
    }
  }
  return { ok: true, tokenCount: tokens.length };
}

export function convertAvapardazTranscriptToWordTokens(
  result: AvapardazTranscriptResult,
  trackId: string,
  speakerName: string,
): PersianWordToken[] {
  const out: PersianWordToken[] = [];
  let idx = 0;

  for (const seg of result.segments) {
    if (seg.words && seg.words.length > 0) {
      for (const w of seg.words) {
        const startSec = Math.max(0, w.startSec);
        const endSec = Math.max(startSec + 0.04, w.endSec);
        out.push({
          id: `asr_tok_${idx++}`,
          trackId,
          speakerName,
          originalText: w.word,
          normalizedText: w.normalizedWord || w.word,
          displayText: w.normalizedWord || w.word,
          range: {
            startFlicks: secondsToFlicks(startSec),
            endFlicks: secondsToFlicks(endSec),
          },
          confidence: Number.isFinite(w.confidence) ? w.confidence : 0.85,
          alignmentSource: 'ASR',
          isDisfluency: false,
          isCrosstalkSuppressed: false,
        });
      }
    } else if (seg.rawText.trim().length > 0) {
      const words = seg.rawText.trim().split(/\s+/).filter(Boolean);
      const segDur = Math.max(0.1, seg.endSec - seg.startSec);
      const step = segDur / Math.max(1, words.length);
      for (let i = 0; i < words.length; i++) {
        const startSec = Math.max(0, seg.startSec + i * step);
        const endSec = Math.max(startSec + 0.04, seg.startSec + (i + 1) * step);
        out.push({
          id: `asr_tok_${idx++}`,
          trackId,
          speakerName,
          originalText: words[i],
          normalizedText: words[i],
          displayText: words[i],
          range: {
            startFlicks: secondsToFlicks(startSec),
            endFlicks: secondsToFlicks(endSec),
          },
          confidence: seg.confidence ?? 0.78,
          alignmentSource: 'ASR',
          isDisfluency: false,
          isCrosstalkSuppressed: false,
        });
      }
    }
  }

  return out;
}

export class UnifiedLocalAsrWorkflowService {
  private readonly browserAdapter: LocalAsrRuntimeAdapter;
  private readonly nativeCompanionAdapter: LocalAsrRuntimeAdapter;
  private readonly modelManager: LocalModelLifecycleManager;

  constructor(options: {
    readonly browserAdapter: LocalAsrRuntimeAdapter;
    readonly nativeCompanionAdapter: LocalAsrRuntimeAdapter;
    readonly modelManager: LocalModelLifecycleManager;
  }) {
    this.browserAdapter = options.browserAdapter;
    this.nativeCompanionAdapter = options.nativeCompanionAdapter;
    this.modelManager = options.modelManager;
  }

  public async runTranscription(params: {
    readonly jobId: string;
    readonly projectId: string;
    readonly trackId: string;
    readonly speakerName: string;
    readonly sourceAssetId: string;
    readonly sourceAssetSha256: string;
    readonly fileName: string;
    readonly sampleRate: number;
    readonly totalSamples: number;
    readonly readSourceRange: (startSample: number, count: number) => Promise<Float32Array>;
    readonly preference?: LocalAsrExecutionPreference;
    readonly preferNativeCompanionWhenReady?: boolean;
    readonly requestedCloudMode?: boolean;
    readonly languageHint?: 'fa' | 'en' | 'fa-en' | 'auto';
    readonly signal?: AbortSignal;
    readonly onProgress?: (event: AsrProgressEvent) => void;
  }): Promise<{
    readonly ok: boolean;
    readonly result?: AvapardazTranscriptResult;
    readonly tokens: PersianWordToken[];
    readonly runtimeTarget?: LocalAsrRuntimeTarget;
    readonly errorCode?: string;
    readonly errorTitleFa?: string;
    readonly errorMessageFa?: string;
    readonly errorMessageEn?: string;
  }> {
    if (params.requestedCloudMode) {
      return {
        ok: false,
        tokens: [],
        errorCode: 'CLOUD_FORBIDDEN',
        errorTitleFa: 'پردازش ابری در حالت محلی مجاز نیست',
        errorMessageFa: 'سیاست حریم خصوصی محلی اجازه ارسال صوت به سرور ابری را نمی‌دهد.',
        errorMessageEn: 'Cloud ASR is disabled under local-first policy.',
      };
    }

    let adapter: LocalAsrRuntimeAdapter = this.browserAdapter;
    if (params.preference === 'NATIVE_COMPANION_ONLY') {
      adapter = this.nativeCompanionAdapter;
    } else if (
      params.preference !== 'BROWSER_ONLY' &&
      params.preferNativeCompanionWhenReady
    ) {
      try {
        const nativeCap = await this.nativeCompanionAdapter.probeCapabilities();
        if (nativeCap.available) {
          adapter = this.nativeCompanionAdapter;
        }
      } catch {
        adapter = this.browserAdapter;
      }
    }

    const snap = this.modelManager.getSnapshot();
    const activeModel = snap.activeModel;
    const ctcVocabulary = activeModel
      ? loadModelCtcVocabulary(activeModel.modelId, activeModel.version)
      : undefined;

    try {
      if (adapter === this.browserAdapter) {
        if (!activeModel) {
          return {
            ok: false,
            tokens: [],
            errorCode: 'MODEL_NOT_INSTALLED',
            errorTitleFa: 'مدل فارسی محلی نصب نشده است',
            errorMessageFa:
              'برای اجرای رونویسی در مرورگر ابتدا مدل فارسی محلی (مانند شناوا ریزه) را نصب یا وارد کنید.',
            errorMessageEn: 'No verified local browser ASR model is installed.',
          };
        }
        await this.browserAdapter.loadModel({
          modelId: activeModel.modelId,
          modelVersion: activeModel.version,
          architecture: activeModel.architecture,
          verifiedSha256Hex: activeModel.verifiedSha256Hex,
          ctcVocabulary: ctcVocabulary && ctcVocabulary.length > 0 ? ctcVocabulary : undefined,
        });
      }

      const result = await adapter.transcribe({
        jobId: params.jobId,
        projectId: params.projectId,
        trackId: params.trackId,
        sourceAssetId: params.sourceAssetId,
        sourceAssetSha256: params.sourceAssetSha256,
        fileName: params.fileName,
        sampleRate: params.sampleRate,
        totalSamples: params.totalSamples,
        readSourceRange: params.readSourceRange,
        languageHint: params.languageHint ?? 'fa',
        signal: params.signal,
        onProgress: params.onProgress,
      });

      const tokens = convertAvapardazTranscriptToWordTokens(
        result,
        params.trackId,
        params.speakerName,
      );

      return {
        ok: true,
        result,
        tokens,
        runtimeTarget: result.runtimeTarget,
      };
    } catch (err) {
      if (err instanceof AsrRuntimeError) {
        return {
          ok: false,
          tokens: [],
          errorCode: err.code,
          errorTitleFa:
            err.code === 'MODEL_NOT_INSTALLED'
              ? 'مدل محلی یافت نشد'
              : 'خطا در اجرای موتور محلی',
          errorMessageFa: err.message,
          errorMessageEn: err.message,
        };
      }
      const message = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        tokens: [],
        errorCode: 'INFERENCE_FAILED',
        errorTitleFa: 'خطا در رونویسی محلی',
        errorMessageFa: message,
        errorMessageEn: message,
      };
    }
  }
}

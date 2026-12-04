import {
  LocalModelLifecycleManager,
  MODEL_CHUNK_SIZE_BYTES,
} from './LocalModelLifecycleManager';
import { saveModelCtcVocabulary } from '../workflow/UnifiedLocalAsrWorkflowService';

export type BrowserModelInstallStage =
  | 'PREPARING'
  | 'VERIFYING_TOKENS'
  | 'STREAMING_ONNX'
  | 'FINALIZING';

export interface BrowserShenavaInstallOutcome {
  readonly ok: boolean;
  readonly modelId?: string;
  readonly modelVersion?: string;
  readonly tokenCount?: number;
  readonly errorMessageFa?: string;
  readonly errorMessageEn?: string;
}

interface InstallShenavaRizehInBrowserParams {
  readonly modelManager: LocalModelLifecycleManager;
  readonly abortSignal?: AbortSignal;
  readonly basePath?: string;
  readonly onProgress?: (percent: number, stage: BrowserModelInstallStage) => void;
}

interface ServerModelArtifactManifestResponse {
  readonly modelId: string;
  readonly modelVersion: string;
  readonly architecture: 'FASTCONFORMER_CTC';
  readonly modelOnnxBytes: number;
  readonly modelOnnxSha256Hex: string;
  readonly tokensBytes: number;
  readonly tokensSha256Hex: string;
  readonly onnxUrl: string;
  readonly tokensUrl: string;
  readonly sampleWavUrl?: string | null;
}

const DEFAULT_BASE_PATH = '/api/v1/local-models/shenava-rizen';

export async function installShenavaRizehInBrowser(
  params: InstallShenavaRizehInBrowserParams,
): Promise<BrowserShenavaInstallOutcome> {
  const install = () => installShenavaRizehInBrowserInternal(params);
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return navigator.locks.request('avapardaz-shahab-model-install', install);
  }
  return install();
}

async function installShenavaRizehInBrowserInternal(
  params: InstallShenavaRizehInBrowserParams,
): Promise<BrowserShenavaInstallOutcome> {
  const basePath = (params.basePath ?? DEFAULT_BASE_PATH).replace(/\/+$/, '');
  const signal = params.abortSignal;

  try {
    params.onProgress?.(2, 'PREPARING');
    const manifestRes = await fetch(`${basePath}/manifest`, { signal });
    if (!manifestRes.ok) {
      const detail = await manifestRes.text().catch(() => '');
      return {
        ok: false,
        errorMessageFa: `آماده‌سازی مانیفست مدل فارسی از سرور ناموفق بود (HTTP ${manifestRes.status}). ${detail}`,
        errorMessageEn: `Failed to fetch model manifest (HTTP ${manifestRes.status}). ${detail}`,
      };
    }

    const manifest = (await manifestRes.json()) as ServerModelArtifactManifestResponse;
    const activeModel = params.modelManager.getSnapshot().activeModel;
    if (
      activeModel &&
      activeModel.modelId === manifest.modelId &&
      activeModel.version === manifest.modelVersion &&
      activeModel.fileSizeBytes === manifest.modelOnnxBytes &&
      activeModel.verifiedSha256Hex.toLowerCase() === manifest.modelOnnxSha256Hex.toLowerCase()
    ) {
      const verification = await params.modelManager.verifyInstalledActiveModelOffline();
      if (verification.ok) {
        params.onProgress?.(100, 'FINALIZING');
        return { ok: true, modelId: activeModel.modelId, modelVersion: activeModel.version };
      }
    }

    params.onProgress?.(6, 'VERIFYING_TOKENS');

    const tokensRes = await fetch(manifest.tokensUrl || `${basePath}/tokens.txt`, { signal });
    if (!tokensRes.ok) {
      return {
        ok: false,
        errorMessageFa: `دریافت فایل واژگان tokens.txt ناموفق بود (HTTP ${tokensRes.status}).`,
        errorMessageEn: `Failed to download tokens.txt (HTTP ${tokensRes.status}).`,
      };
    }

    const tokensText = await tokensRes.text();
    const vocabSaved = saveModelCtcVocabulary(manifest.modelId, manifest.modelVersion, tokensText);
    if (!vocabSaved.ok) {
      return {
        ok: false,
        errorMessageFa: vocabSaved.error ?? 'فایل tokens.txt نامعتبر است.',
        errorMessageEn: vocabSaved.error ?? 'Invalid tokens.txt vocabulary.',
      };
    }

    params.onProgress?.(10, 'STREAMING_ONNX');
    const onnxUrl = manifest.onnxUrl || `${basePath}/model.int8.onnx`;

    const installRes = await params.modelManager.installOrUpdateFromStream({
      manifest: {
        modelId: manifest.modelId,
        modelVersion: manifest.modelVersion,
        architecture: manifest.architecture ?? 'FASTCONFORMER_CTC',
        fileName: 'model.int8.onnx',
        expectedByteLength: manifest.modelOnnxBytes,
        expectedSha256Hex: manifest.modelOnnxSha256Hex,
      },
      stream: {
        supportsRangeResume: true,
        async fetchRange(start: number, end: number, chunkSignal?: AbortSignal): Promise<Uint8Array> {
          const inclusiveEnd = Math.max(start, end - 1);
          const res = await fetch(onnxUrl, {
            headers: {
              Range: `bytes=${start}-${inclusiveEnd}`,
            },
            signal: chunkSignal ?? signal,
          });
          if (!res.ok && res.status !== 206) {
            throw new Error(`HTTP_${res.status}_ONNX_RANGE_FETCH`);
          }
          const buf = await res.arrayBuffer();
          const bytes = new Uint8Array(buf);
          const expectedLen = end - start;
          if (bytes.byteLength === expectedLen) {
            return bytes;
          }
          if (bytes.byteLength >= end) {
            return bytes.slice(start, end);
          }
          throw new Error(`Unexpected ONNX range size (${bytes.byteLength} !== ${expectedLen}).`);
        },
      },
      chunkSizeBytes: MODEL_CHUNK_SIZE_BYTES,
      sourceOrigin: 'avapardaz-local-registry',
      license: 'CC-BY-4.0 (Shenava-Rizeh)',
      abortSignal: signal,
      onProgress: (pct) => {
        const mapped = Math.min(98, Math.max(10, Math.round(10 + pct * 0.88)));
        params.onProgress?.(mapped, pct >= 98 ? 'FINALIZING' : 'STREAMING_ONNX');
      },
    });

    if (!installRes.ok) {
      return {
        ok: false,
        errorMessageFa:
          installRes.error ?? 'نصب یا راستی‌آزمایی SHA-256 فایل ONNX در OPFS ناموفق بود.',
        errorMessageEn: installRes.error ?? 'ONNX OPFS installation or SHA-256 verification failed.',
      };
    }

    params.onProgress?.(100, 'FINALIZING');
    return {
      ok: true,
      modelId: manifest.modelId,
      modelVersion: manifest.modelVersion,
      tokenCount: vocabSaved.tokenCount,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      errorMessageFa: `خطا در نصب خودکار مدل فارسی: ${msg}`,
      errorMessageEn: `Failed to install browser Persian model: ${msg}`,
    };
  }
}

export async function fetchBundledBrowserSampleWav(options?: {
  readonly signal?: AbortSignal;
  readonly basePath?: string;
}): Promise<{
  readonly wavBytes: Uint8Array;
  readonly filename: string;
  readonly mimeType: string;
}> {
  const basePath = (options?.basePath ?? DEFAULT_BASE_PATH).replace(/\/+$/, '');
  const res = await fetch(`${basePath}/sample.wav`, { signal: options?.signal });
  if (!res.ok) {
    throw new Error(`FAILED_TO_FETCH_BUNDLED_SAMPLE_WAV (HTTP ${res.status})`);
  }
  const wavBytes = new Uint8Array(await res.arrayBuffer());
  return {
    wavBytes,
    filename: 'shenava-sample-fa.wav',
    mimeType: 'audio/wav',
  };
}

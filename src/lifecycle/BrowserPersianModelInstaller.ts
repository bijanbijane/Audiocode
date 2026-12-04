/**
 * Browser-side installer for the Shenava-Rizeh Persian CTC model.
 * Uses the local manifest API and verifies tokens before persisting them.
 */

import { sha256Bytes } from '../utils/StreamingSha256';
import { parseCtcTokensTxt } from './CanonicalModelProvenance';
import {
  LocalModelLifecycleManager,
  MODEL_CHUNK_SIZE_BYTES,
  type LocalModelLifecycleSnapshot,
} from './LocalModelLifecycleManager';
import { saveModelCtcVocabulary } from '../workflow/UnifiedLocalAsrWorkflowService';

export type BrowserModelInstallStage =
  | 'PREPARING'
  | 'VERIFYING_TOKENS'
  | 'STREAMING_ONNX'
  | 'FINALIZING'
  | 'COMPLETED';

export interface BrowserPersianModelInstallResult {
  readonly ok: boolean;
  readonly modelId?: string;
  readonly modelVersion?: string;
  readonly tokenCount?: number;
  readonly sampleAudioAvailable?: boolean;
  readonly snapshot: LocalModelLifecycleSnapshot;
  readonly errorCode?: string;
  readonly errorMessageFa?: string;
  readonly errorMessageEn?: string;
}

export interface InstallShenavaRizehInBrowserOptions {
  readonly modelManager: LocalModelLifecycleManager;
  readonly fetchFn?: typeof fetch;
  readonly basePath?: string;
  readonly chunkSizeBytes?: number;
  readonly abortSignal?: AbortSignal;
  readonly saveVocabularyFn?: (
    modelId: string,
    version: string,
    tokensTxt: string,
  ) => { readonly ok: boolean; readonly tokenCount: number; readonly error?: string };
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
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

function isSafeLocalArtifactUrl(value: string): boolean {
  if (!value.startsWith('/api/v1/local-models/')) return false;
  if (value.startsWith('//') || value.includes('..') || value.includes('\\')) return false;

  try {
    const parsed = new URL(value, 'http://localhost');
    return parsed.origin === 'http://localhost' &&
      parsed.pathname.startsWith('/api/v1/local-models/');
  } catch {
    return false;
  }
}

function failure(
  manager: LocalModelLifecycleManager,
  errorCode: string,
  message: string,
  aborted = false,
): BrowserPersianModelInstallResult {
  return {
    ok: false,
    snapshot: manager.getSnapshot(),
    errorCode: aborted ? 'INSTALL_ABORTED' : errorCode,
    errorMessageFa: aborted
      ? 'نصب مدل فارسی توسط کاربر متوقف شد.'
      : `نصب مدل فارسی ناموفق بود: ${message}`,
    errorMessageEn: aborted ? 'Model installation was aborted.' : message,
  };
}

export async function installShenavaRizehInBrowser(
  options: InstallShenavaRizehInBrowserOptions,
): Promise<BrowserPersianModelInstallResult> {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return navigator.locks.request(
      'avapardaz-shahab-model-install',
      () => installShenavaRizehInBrowserInternal(options),
    );
  }

  return installShenavaRizehInBrowserInternal(options);
}

async function installShenavaRizehInBrowserInternal(
  options: InstallShenavaRizehInBrowserOptions,
): Promise<BrowserPersianModelInstallResult> {
  const manager = options.modelManager;
  const fetchImpl = options.fetchFn ?? fetch;
  const signal = options.abortSignal;
  const basePath = (options.basePath ?? DEFAULT_BASE_PATH).replace(/\/+$/, '');
  const chunkSizeBytes = Math.min(
    MODEL_CHUNK_SIZE_BYTES,
    Math.max(1024, Math.floor(options.chunkSizeBytes ?? MODEL_CHUNK_SIZE_BYTES)),
  );
  const saveVocabulary = options.saveVocabularyFn ?? saveModelCtcVocabulary;

  try {
    if (!manager.getSnapshot().initialized) {
      await manager.initialize();
    }

    if (signal?.aborted) {
      return failure(manager, 'INSTALL_ABORTED', 'Aborted.', true);
    }

    options.onProgress?.(2, 'PREPARING');

    const manifestResponse = await fetchImpl(`${basePath}/manifest`, {
      method: 'GET',
      signal,
    });

    if (!manifestResponse.ok) {
      const detail = await manifestResponse.text().catch(() => '');
      return failure(
        manager,
        'MODEL_MANIFEST_HTTP_FAILED',
        `Manifest request failed with HTTP ${manifestResponse.status}. ${detail}`,
        signal?.aborted,
      );
    }

    const manifest = (await manifestResponse.json()) as ServerModelArtifactManifestResponse;

    if (
      !manifest ||
      typeof manifest.modelId !== 'string' ||
      !manifest.modelId.trim() ||
      typeof manifest.modelVersion !== 'string' ||
      !manifest.modelVersion.trim() ||
      manifest.architecture !== 'FASTCONFORMER_CTC' ||
      !Number.isSafeInteger(manifest.modelOnnxBytes) ||
      manifest.modelOnnxBytes <= 0 ||
      !Number.isSafeInteger(manifest.tokensBytes) ||
      manifest.tokensBytes <= 0 ||
      !SHA256_HEX_RE.test(manifest.modelOnnxSha256Hex ?? '') ||
      !SHA256_HEX_RE.test(manifest.tokensSha256Hex ?? '') ||
      !isSafeLocalArtifactUrl(manifest.onnxUrl) ||
      !isSafeLocalArtifactUrl(manifest.tokensUrl) ||
      (manifest.sampleWavUrl != null && !isSafeLocalArtifactUrl(manifest.sampleWavUrl))
    ) {
      return failure(manager, 'INVALID_MODEL_MANIFEST', 'The model manifest is invalid.');
    }

    options.onProgress?.(6, 'VERIFYING_TOKENS');

    const tokensResponse = await fetchImpl(manifest.tokensUrl, {
      method: 'GET',
      signal,
    });

    if (!tokensResponse.ok) {
      return failure(
        manager,
        'TOKENS_HTTP_FAILED',
        `tokens.txt request failed with HTTP ${tokensResponse.status}.`,
        signal?.aborted,
      );
    }

    const tokenBytes = new Uint8Array(await tokensResponse.arrayBuffer());

    if (tokenBytes.byteLength !== manifest.tokensBytes) {
      return failure(
        manager,
        'TOKENS_SIZE_MISMATCH',
        `Expected ${manifest.tokensBytes} token bytes, received ${tokenBytes.byteLength}.`,
      );
    }

    const actualTokensSha = sha256Bytes(tokenBytes);
    if (actualTokensSha.toLowerCase() !== manifest.tokensSha256Hex.toLowerCase()) {
      return failure(manager, 'TOKENS_VERIFICATION_FAILED', 'tokens.txt SHA-256 mismatch.');
    }

    const tokensText = new TextDecoder('utf-8', { fatal: true }).decode(tokenBytes);
    const parsedTokens = parseCtcTokensTxt(tokensText);

    if (!parsedTokens || parsedTokens.length === 0) {
      return failure(manager, 'TOKENS_PARSE_FAILED', 'tokens.txt contains no valid CTC tokens.');
    }

    const currentSnapshot = manager.getSnapshot();
    const activeModel = currentSnapshot.activeModel;

    if (
      activeModel &&
      activeModel.modelId === manifest.modelId &&
      activeModel.version === manifest.modelVersion &&
      activeModel.fileSizeBytes === manifest.modelOnnxBytes &&
      activeModel.verifiedSha256Hex.toLowerCase() === manifest.modelOnnxSha256Hex.toLowerCase()
    ) {
      const verification = await manager.verifyInstalledActiveModelOffline();

      if (verification.ok) {
        const vocabResult = saveVocabulary(manifest.modelId, manifest.modelVersion, tokensText);

        if (!vocabResult.ok) {
          return failure(
            manager,
            'TOKENS_PARSE_FAILED',
            vocabResult.error ?? 'Failed to persist the CTC vocabulary.',
          );
        }

        options.onProgress?.(100, 'COMPLETED');

        return {
          ok: true,
          modelId: manifest.modelId,
          modelVersion: manifest.modelVersion,
          tokenCount: vocabResult.tokenCount,
          sampleAudioAvailable: Boolean(manifest.sampleWavUrl),
          snapshot: manager.getSnapshot(),
        };
      }
    }

    options.onProgress?.(10, 'STREAMING_ONNX');

    const installResult = await manager.installOrUpdateFromStream({
      manifest: {
        modelId: manifest.modelId,
        modelVersion: manifest.modelVersion,
        architecture: 'FASTCONFORMER_CTC',
        fileName: 'model.int8.onnx',
        expectedByteLength: manifest.modelOnnxBytes,
        expectedSha256Hex: manifest.modelOnnxSha256Hex.toLowerCase(),
      },
      stream: {
        supportsRangeResume: true,
        async fetchRange(start: number, end: number, chunkSignal?: AbortSignal): Promise<Uint8Array> {
          const inclusiveEnd = end - 1;
          const response = await fetchImpl(manifest.onnxUrl, {
            method: 'GET',
            headers: {
              Range: `bytes=${start}-${inclusiveEnd}`,
            },
            signal: chunkSignal ?? signal,
          });

          if (response.status !== 206) {
            throw new Error(`ONNX_RANGE_HTTP_${response.status}`);
          }

          const bytes = new Uint8Array(await response.arrayBuffer());
          const expectedLength = end - start;

          if (bytes.byteLength !== expectedLength) {
            throw new Error(
              `ONNX_RANGE_SIZE_MISMATCH: expected ${expectedLength}, received ${bytes.byteLength}.`,
            );
          }

          return bytes;
        },
      },
      chunkSizeBytes,
      abortSignal: signal,
      sourceOrigin: 'avapardaz-local-registry',
      license: 'Apache-2.0',
      onProgress: (percent) => {
        const mapped = Math.min(98, Math.max(10, Math.round(10 + (percent / 100) * 88)));
        options.onProgress?.(mapped, percent >= 98 ? 'FINALIZING' : 'STREAMING_ONNX');
      },
    });

    if (!installResult.ok) {
      return {
        ok: false,
        snapshot: installResult.snapshot,
        errorCode: installResult.errorCode ?? 'ONNX_STREAM_INSTALL_FAILED',
        errorMessageFa: installResult.snapshot.lastError ?? 'نصب و بررسی صحت فایل ONNX ناموفق بود.',
        errorMessageEn: installResult.snapshot.lastError ?? 'ONNX installation or integrity verification failed.',
      };
    }

    const vocabResult = saveVocabulary(manifest.modelId, manifest.modelVersion, tokensText);

    if (!vocabResult.ok) {
      return {
        ok: false,
        snapshot: manager.getSnapshot(),
        errorCode: 'TOKENS_PARSE_FAILED',
        errorMessageFa: vocabResult.error ?? 'ساختار فایل واژگان نامعتبر است.',
        errorMessageEn: vocabResult.error ?? 'Failed to persist the CTC vocabulary.',
      };
    }

    options.onProgress?.(100, 'COMPLETED');

    return {
      ok: true,
      modelId: manifest.modelId,
      modelVersion: manifest.modelVersion,
      tokenCount: vocabResult.tokenCount,
      sampleAudioAvailable: Boolean(manifest.sampleWavUrl),
      snapshot: manager.getSnapshot(),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return failure(
      manager,
      'BROWSER_MODEL_INSTALL_FAILED',
      message,
      signal?.aborted,
    );
  }
}

export async function fetchBundledBrowserSampleWav(options?: {
  readonly fetchFn?: typeof fetch;
  readonly signal?: AbortSignal;
  readonly basePath?: string;
}): Promise<{
  readonly filename: string;
  readonly mimeType: 'audio/wav';
  readonly wavBytes: Uint8Array;
}> {
  const fetchImpl = options?.fetchFn ?? fetch;
  const basePath = (options?.basePath ?? DEFAULT_BASE_PATH).replace(/\/+$/, '');
  const response = await fetchImpl(`${basePath}/sample.wav`, {
    method: 'GET',
    signal: options?.signal,
  });

  if (!response.ok) {
    throw new Error(`SAMPLE_WAV_HTTP_${response.status}`);
  }

  const wavBytes = new Uint8Array(await response.arrayBuffer());

  if (
    wavBytes.byteLength < 44 ||
    wavBytes[0] !== 0x52 ||
    wavBytes[1] !== 0x49 ||
    wavBytes[2] !== 0x46 ||
    wavBytes[3] !== 0x46
  ) {
    throw new Error('INVALID_SAMPLE_WAV_HEADER: Expected RIFF audio/wav payload.');
  }

  return {
    filename: 'shenava-sample-fa.wav',
    mimeType: 'audio/wav',
    wavBytes,
  };
}

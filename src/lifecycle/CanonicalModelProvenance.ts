import type { ModelArchitecture } from './ModelRepositoryContracts';

export const PERSIAN_NORMALIZATION_CONTRACT_VERSION = 'FA-NORM-2.0.0' as const;

export interface CanonicalModelArtifactSpec {
  readonly filename: string;
  readonly role: 'encoder' | 'decoder' | 'tokens' | 'config' | 'sample';
  readonly byteLength: number;
  readonly sha256Hex: string;
  readonly required: boolean;
}

export interface CanonicalTensorIoSpec {
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
}

export interface CanonicalModelManifest {
  readonly contractVersion: string;
  readonly modelId: string;
  readonly version: string;
  readonly displayName: string;
  readonly architecture: ModelArchitecture;
  readonly supportedRuntimes: readonly ('BROWSER_WASM_CPU' | 'BROWSER_WEBGPU' | 'NATIVE_COMPANION_CPU')[];
  readonly minOnnxOpset: number;
  readonly maxOnnxOpset: number;
  readonly minimumMemoryBudgetBytes: number;
  readonly licenseSpdx: string;
  readonly sourceUrl?: string;
  readonly artifacts: readonly CanonicalModelArtifactSpec[];
  readonly tensorContract?: CanonicalTensorIoSpec;
}

export interface RuntimeCompatibilityProbeInput {
  readonly runtimeTarget: 'BROWSER_WASM_CPU' | 'BROWSER_WEBGPU' | 'NATIVE_COMPANION_CPU';
  readonly wasmAvailable: boolean;
  readonly simdAvailable: boolean;
  readonly webGpuAvailable: boolean;
  readonly sharedArrayBufferAvailable: boolean;
  readonly availableMemoryBudgetBytes: number;
  readonly maxSupportedOnnxOpset: number;
}

export interface ModelCompatibilityReport {
  readonly compatible: boolean;
  readonly reasons: readonly string[];
  readonly runtimeTarget: RuntimeCompatibilityProbeInput['runtimeTarget'];
}

export interface ManifestValidationReport {
  readonly valid: boolean;
  readonly errors: readonly string[];
}

const SHA256_RE = /^[a-f0-9]{64}$/i;

export function validateCanonicalModelManifest(
  manifest: CanonicalModelManifest,
): ManifestValidationReport {
  const errors: string[] = [];
  if (!manifest || typeof manifest !== 'object') {
    return { valid: false, errors: ['Canonical manifest object is required.'] };
  }
  if (!manifest.modelId || !manifest.modelId.trim()) {
    errors.push('Manifest modelId is required.');
  }
  if (!manifest.version || !manifest.version.trim()) {
    errors.push('Manifest version is required.');
  }
  if (manifest.architecture !== 'FASTCONFORMER_CTC' && manifest.architecture !== 'WHISPER_SEQ2SEQ') {
    errors.push(`Unsupported architecture: ${String(manifest.architecture)}`);
  }
  if (!Array.isArray(manifest.artifacts) || manifest.artifacts.length === 0) {
    errors.push('Manifest must declare at least one model artifact.');
  } else {
    for (const artifact of manifest.artifacts) {
      if (!artifact.filename || !artifact.filename.trim()) {
        errors.push('Artifact entry is missing filename.');
      }
      if (!Number.isFinite(artifact.byteLength) || artifact.byteLength <= 0) {
        errors.push(`Artifact "${artifact.filename}" must have a positive byteLength.`);
      }
      if (!SHA256_RE.test(artifact.sha256Hex)) {
        errors.push(`Artifact "${artifact.filename}" has invalid SHA-256 digest.`);
      }
    }
  }
  if (manifest.minOnnxOpset > manifest.maxOnnxOpset) {
    errors.push('Manifest minOnnxOpset cannot exceed maxOnnxOpset.');
  }
  return { valid: errors.length === 0, errors };
}

export function evaluateModelRuntimeCompatibility(
  manifest: CanonicalModelManifest,
  probe: RuntimeCompatibilityProbeInput,
): ModelCompatibilityReport {
  const reasons: string[] = [];
  if (
    Array.isArray(manifest.supportedRuntimes) &&
    manifest.supportedRuntimes.length > 0 &&
    !manifest.supportedRuntimes.includes(probe.runtimeTarget)
  ) {
    reasons.push(`Model ${manifest.modelId} does not support runtime target ${probe.runtimeTarget}.`);
  }
  if (probe.runtimeTarget === 'BROWSER_WASM_CPU' && !probe.wasmAvailable) {
    reasons.push('WebAssembly runtime is unavailable in current browser environment.');
  }
  if (probe.runtimeTarget === 'BROWSER_WEBGPU' && !probe.webGpuAvailable && !probe.wasmAvailable) {
    reasons.push('Neither WebGPU nor WASM fallback is available.');
  }
  if (manifest.minOnnxOpset > probe.maxSupportedOnnxOpset) {
    reasons.push(
      `Model requires ONNX Opset >= ${manifest.minOnnxOpset}, runtime supports up to ${probe.maxSupportedOnnxOpset}.`,
    );
  }
  if (
    manifest.minimumMemoryBudgetBytes > 0 &&
    probe.availableMemoryBudgetBytes > 0 &&
    probe.availableMemoryBudgetBytes < manifest.minimumMemoryBudgetBytes
  ) {
    reasons.push(
      `Insufficient memory budget (${probe.availableMemoryBudgetBytes} B < required ${manifest.minimumMemoryBudgetBytes} B).`,
    );
  }
  return {
    compatible: reasons.length === 0,
    reasons,
    runtimeTarget: probe.runtimeTarget,
  };
}

export function validateOnnxSessionTensorContract(
  manifest: CanonicalModelManifest,
  actualInputs: readonly string[],
  actualOutputs: readonly string[],
): ManifestValidationReport {
  const errors: string[] = [];
  const contract = manifest.tensorContract;
  if (!contract) {
    if (actualInputs.length === 0 || actualOutputs.length === 0) {
      errors.push('ONNX session reported empty inputs or outputs.');
    }
    return { valid: errors.length === 0, errors };
  }
  for (const reqIn of contract.inputNames) {
    if (!actualInputs.includes(reqIn)) {
      errors.push(`Missing required ONNX input tensor "${reqIn}".`);
    }
  }
  for (const reqOut of contract.outputNames) {
    if (!actualOutputs.includes(reqOut)) {
      errors.push(`Missing required ONNX output tensor "${reqOut}".`);
    }
  }
  return { valid: errors.length === 0, errors };
}

export const CANONICAL_PERSIAN_ASR_CATALOG: readonly CanonicalModelManifest[] = [
  {
    contractVersion: PERSIAN_NORMALIZATION_CONTRACT_VERSION,
    modelId: 'shenava-rizen-fa-fastconformer-int8',
    version: '1.0.0',
    displayName: 'Shenava-Rizeh Persian FastConformer CTC (INT8)',
    architecture: 'FASTCONFORMER_CTC',
    supportedRuntimes: ['BROWSER_WASM_CPU', 'NATIVE_COMPANION_CPU'],
    minOnnxOpset: 11,
    maxOnnxOpset: 21,
    minimumMemoryBudgetBytes: 96 * 1024 * 1024,
    licenseSpdx: 'CC-BY-4.0',
    artifacts: [
      {
        filename: 'model.int8.onnx',
        role: 'encoder',
        byteLength: 36_847_000,
        sha256Hex: '0'.repeat(64),
        required: true,
      },
      {
        filename: 'tokens.txt',
        role: 'tokens',
        byteLength: 10_240,
        sha256Hex: '0'.repeat(64),
        required: true,
      },
    ],
    tensorContract: {
      inputNames: ['audio_signal', 'length'],
      outputNames: ['logprobs'],
    },
  },
];

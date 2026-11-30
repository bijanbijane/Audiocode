export type ShahabEngineExecutionStatus =
  | 'AVAILABLE'
  | 'EXPERIMENTAL_UNVERIFIED'
  | 'MODEL_NOT_AVAILABLE'
  | 'RUNTIME_UNAVAILABLE';

export interface ShahabEngineFallbackRecord {
  readonly source: 'SHAHAB_ZIPFORMER_TRANSDUCER' | 'SHAHAB_KOOCHIK_CTC';
  readonly destination: 'SHAHAB_ZIPFORMER_TRANSDUCER' | 'SHAHAB_KOOCHIK_CTC' | 'NONE';
  readonly reason: string;
  readonly outcome: 'NOT_REQUESTED' | 'SUCCEEDED' | 'FAILED';
}

export interface ShahabEngineIdentity {
  readonly engineId: 'SHAHAB';
  readonly displayName: 'SHAHAB Persian ASR';
  readonly modelId: string;
  readonly modelVersion: string;
  readonly modelHash: string | null;
  readonly runtimeTarget:
    | 'BROWSER_WASM_CPU'
    | 'NATIVE_COMPANION_CPU'
    | 'SHERPA_NATIVE_CLI';
  readonly capabilities: readonly string[];
  readonly executionStatus: ShahabEngineExecutionStatus;
  readonly fallbackPolicy: 'ZIPFORMER_EXPERIMENTAL_ONLY' | 'KOOCHIK_PRIMARY';
  readonly fallback: ShahabEngineFallbackRecord;
}

export class ShahabEngineRegistry {
  private readonly identities = new Map<string, ShahabEngineIdentity>();

  public register(identity: ShahabEngineIdentity): ShahabEngineIdentity {
    const key = `${identity.engineId}:${identity.modelId}:${identity.modelVersion}`;
    if (this.identities.has(key)) {
      throw new Error(`SHAHAB_ENGINE_DUPLICATE_REGISTRATION: ${key}`);
    }
    this.identities.set(key, Object.freeze({ ...identity, capabilities: Object.freeze([...identity.capabilities]) }));
    return this.get(identity.modelId, identity.modelVersion);
  }

  public get(modelId: string, modelVersion: string): ShahabEngineIdentity {
    const identity = this.identities.get(`SHAHAB:${modelId}:${modelVersion}`);
    if (!identity) {
      throw new Error(`SHAHAB_ENGINE_MODEL_NOT_REGISTERED: ${modelId}@${modelVersion}`);
    }
    return identity;
  }

  public list(): readonly ShahabEngineIdentity[] {
    return Object.freeze([...this.identities.values()]);
  }
}

export function createCanonicalShahabEngineRegistry(params?: {
  readonly zipformerModelAvailable?: boolean;
  readonly koochikNativeAvailable?: boolean;
}): ShahabEngineRegistry {
  const zipformerAvailable = params?.zipformerModelAvailable === true;
  const koochikAvailable = params?.koochikNativeAvailable === true;
  const fallbackOutcome: ShahabEngineFallbackRecord['outcome'] =
    koochikAvailable ? 'SUCCEEDED' : 'NOT_REQUESTED';

  const registry = new ShahabEngineRegistry();
  registry.register({
    engineId: 'SHAHAB',
    displayName: 'SHAHAB Persian ASR',
    modelId: 'persian-zipformer-transducer',
    modelVersion: '1.0.0-shahab-zipformer-int8',
    modelHash: '08735923618e196bd093b369f6843c8a390a6113a391e7b7095115582fd2cd27',
    runtimeTarget: 'BROWSER_WASM_CPU',
    capabilities: ['ZIPFORMER_TRANSDUCER', 'OFFLINE', 'CANCELLABLE_CHUNK_PROCESSING'],
    executionStatus: zipformerAvailable ? 'EXPERIMENTAL_UNVERIFIED' : 'MODEL_NOT_AVAILABLE',
    fallbackPolicy: 'ZIPFORMER_EXPERIMENTAL_ONLY',
    fallback: {
      source: 'SHAHAB_ZIPFORMER_TRANSDUCER',
      destination: koochikAvailable ? 'SHAHAB_KOOCHIK_CTC' : 'NONE',
      reason: 'Zipformer parity is not established; normal Studio execution prefers the verified Koochik native CTC path.',
      outcome: fallbackOutcome,
    },
  });
  registry.register({
    engineId: 'SHAHAB',
    displayName: 'SHAHAB Persian ASR',
    modelId: 'Reza2kn/Shenava-Koochik-v1.0-sherpa-onnx',
    modelVersion: '1.0.0-koochik-ctc',
    modelHash: null,
    runtimeTarget: 'NATIVE_COMPANION_CPU',
    capabilities: ['FASTCONFORMER_CTC', 'OFFLINE', 'NATIVE_COMPANION'],
    executionStatus: koochikAvailable ? 'AVAILABLE' : 'RUNTIME_UNAVAILABLE',
    fallbackPolicy: 'KOOCHIK_PRIMARY',
    fallback: {
      source: 'SHAHAB_KOOCHIK_CTC',
      destination: 'NONE',
      reason: 'Koochik is the normal native Studio model; no cloud or undocumented fallback is permitted.',
      outcome: 'NOT_REQUESTED',
    },
  });
  return registry;
}

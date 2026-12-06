export type ShahabEngineExecutionStatus =
  | 'AVAILABLE'
  | 'EXPERIMENTAL_UNVERIFIED'
  | 'MODEL_NOT_AVAILABLE'
  | 'RUNTIME_UNAVAILABLE';

export interface ShahabEngineFallbackRecord {
  readonly source: 'SHAHAB_ZIPFORMER_TRANSDUCER' | 'SHAHAB_RIZEH_CTC' | 'SHAHAB_KOOCHIK_CTC';
  readonly destination: 'SHAHAB_ZIPFORMER_TRANSDUCER' | 'SHAHAB_RIZEH_CTC' | 'SHAHAB_KOOCHIK_CTC' | 'NONE';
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
  readonly fallbackPolicy: 'ZIPFORMER_EXPERIMENTAL_ONLY' | 'RIZEH_PRIMARY' | 'KOOCHIK_EXPLICIT';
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
  readonly rizehNativeAvailable?: boolean;
  readonly koochikNativeAvailable?: boolean;
}): ShahabEngineRegistry {
  const zipformerAvailable = params?.zipformerModelAvailable === true;
  const rizehAvailable = params?.rizehNativeAvailable === true;
  const koochikAvailable = params?.koochikNativeAvailable === true;
  const fallbackOutcome: ShahabEngineFallbackRecord['outcome'] = 'NOT_REQUESTED';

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
      destination: rizehAvailable ? 'SHAHAB_RIZEH_CTC' : 'NONE',
      reason: 'Zipformer parity is not established; normal Persian execution prefers the approved lightweight Shenava-Rizeh native CTC path.',
      outcome: fallbackOutcome,
    },
  });
  registry.register({
    engineId: 'SHAHAB',
    displayName: 'SHAHAB Persian ASR',
    modelId: 'Reza2kn/Shenava-Rizeh',
    modelVersion: '1.0.0-rizeh-int8',
    modelHash: '6bdd4ab80626ddfe0b19338a5c96fcc4f2021ad78899cece20a805a48dc5250d',
    runtimeTarget: 'NATIVE_COMPANION_CPU',
    capabilities: ['FASTCONFORMER_CTC', 'INT8', 'OFFLINE', 'NATIVE_COMPANION'],
    executionStatus: rizehAvailable ? 'AVAILABLE' : 'MODEL_NOT_AVAILABLE',
    fallbackPolicy: 'RIZEH_PRIMARY',
    fallback: {
      source: 'SHAHAB_RIZEH_CTC',
      destination: 'NONE',
      reason: 'Shenava-Rizeh INT8 is the approved lightweight Persian v1 default; larger models require explicit selection.',
      outcome: 'NOT_REQUESTED',
    },
  });
  registry.register({
    engineId: 'SHAHAB',
    displayName: 'SHAHAB Persian ASR — Quality Profile',
    modelId: 'Reza2kn/Shenava-Koochik-v1.0-sherpa-onnx',
    modelVersion: '1.0.0-koochik-ctc',
    modelHash: null,
    runtimeTarget: 'NATIVE_COMPANION_CPU',
    capabilities: ['FASTCONFORMER_CTC', 'FP32', 'OFFLINE', 'NATIVE_COMPANION', 'EXPLICIT_SELECTION_ONLY'],
    executionStatus: koochikAvailable ? 'AVAILABLE' : 'MODEL_NOT_AVAILABLE',
    fallbackPolicy: 'KOOCHIK_EXPLICIT',
    fallback: {
      source: 'SHAHAB_KOOCHIK_CTC',
      destination: 'NONE',
      reason: 'Koochik remains a separately selectable quality profile and is not the automatic lightweight Persian default.',
      outcome: 'NOT_REQUESTED',
    },
  });
  return registry;
}

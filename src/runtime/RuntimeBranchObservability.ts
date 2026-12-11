/**
 * WASM-F008 — structured runtime-branch observability without audio/transcript PII.
 * Records which ORT/WASM path actually ran; capability presence alone is not success.
 */

export type RuntimeBranchStage =
  | 'artifact_fetch'
  | 'decompression'
  | 'integrity_validation'
  | 'cache_decision'
  | 'runtime_initialization'
  | 'backend_selection'
  | 'model_loading'
  | 'inference'
  | 'persistence';

export interface RuntimeBranchEvent {
  readonly stage: RuntimeBranchStage;
  readonly ok: boolean;
  readonly backend?: 'wasm' | 'webgpu' | 'unknown';
  readonly detail?: string;
  readonly atMs: number;
}

export type RuntimeBranchListener = (event: RuntimeBranchEvent) => void;

const listeners = new Set<RuntimeBranchListener>();
const recent: RuntimeBranchEvent[] = [];
const MAX_RECENT = 64;

export function subscribeRuntimeBranchEvents(listener: RuntimeBranchListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function emitRuntimeBranchEvent(
  event: Omit<RuntimeBranchEvent, 'atMs'> & { readonly atMs?: number },
): RuntimeBranchEvent {
  const full: RuntimeBranchEvent = {
    stage: event.stage,
    ok: event.ok,
    backend: event.backend,
    detail: event.detail ? String(event.detail).slice(0, 240) : undefined,
    atMs: event.atMs ?? Date.now(),
  };
  recent.push(full);
  while (recent.length > MAX_RECENT) recent.shift();
  for (const listener of listeners) {
    try {
      listener(full);
    } catch {
      /* never throw from observability */
    }
  }
  return full;
}

export function getRecentRuntimeBranchEvents(): readonly RuntimeBranchEvent[] {
  return [...recent];
}

/** Test hook */
export function clearRuntimeBranchEvents(): void {
  recent.length = 0;
  listeners.clear();
}

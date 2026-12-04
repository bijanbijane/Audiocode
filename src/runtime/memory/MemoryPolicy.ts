const MiB = 1024 * 1024;

export interface MemoryPolicyConfig {
  readonly hardLimitBytes: number;
  readonly targetBytes: number;
  readonly throttleBytes: number;
  readonly emergencyBytes: number;
  readonly audioCacheBytes: number;
}

export const AVAPARDAZ_MEMORY_POLICY: MemoryPolicyConfig = Object.freeze({
  hardLimitBytes: 1024 * MiB,
  targetBytes: 850 * MiB,
  throttleBytes: 900 * MiB,
  emergencyBytes: 950 * MiB,
  audioCacheBytes: 32 * MiB,
});

export const AVAPARDAZ_AUDIO_CACHE_SPLIT = Object.freeze({
  mainThreadBytes: 24 * MiB,
  workerFallbackBytes: 8 * MiB,
});

export function validateMemoryPolicy(policy: MemoryPolicyConfig): void {
  const fields: Array<[string, number]> = [
    ['hardLimitBytes', policy.hardLimitBytes],
    ['targetBytes', policy.targetBytes],
    ['throttleBytes', policy.throttleBytes],
    ['emergencyBytes', policy.emergencyBytes],
    ['audioCacheBytes', policy.audioCacheBytes],
  ];
  for (const [name, value] of fields) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new RangeError(`MemoryPolicy "${name}" must be a positive safe integer, got ${String(value)}.`);
    }
  }
  if (
    !(
      policy.targetBytes < policy.throttleBytes &&
      policy.throttleBytes < policy.emergencyBytes &&
      policy.emergencyBytes <= policy.hardLimitBytes
    )
  ) {
    throw new RangeError(
      'MemoryPolicy requires targetBytes < throttleBytes < emergencyBytes <= hardLimitBytes.',
    );
  }
}

export function measureTypedArrayListBackingBytes(
  arrays: ReadonlyArray<ArrayBufferView | null | undefined>,
): number | null {
  if (!Array.isArray(arrays) || arrays.length === 0) {
    return 0;
  }
  const seenBuffers = new Set<ArrayBufferLike>();
  let total = 0;
  for (const view of arrays) {
    if (!view || !view.buffer) continue;
    if (typeof SharedArrayBuffer !== 'undefined' && view.buffer instanceof SharedArrayBuffer) {
      return null;
    }
    if (!seenBuffers.has(view.buffer)) {
      seenBuffers.add(view.buffer);
      total += view.buffer.byteLength;
    }
  }
  return total;
}

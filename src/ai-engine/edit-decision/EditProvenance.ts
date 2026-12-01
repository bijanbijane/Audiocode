import {
  EDL_SCHEMA_VERSION,
  EditDecisionListSnapshot,
  EditProposal,
  EditValidationFailure,
  EdlPersistenceStatus,
  EdlSourceContext,
} from './EditDecisionTypes';

export interface EdlStorageAdapter {
  saveEdlJson(edlId: string, serializedJson: string): Promise<void>;
  loadEdlJson(edlId: string): Promise<string | null>;
}

/**
 * SHA-256 round constants and initial state from FIPS 180-4.
 * Implemented synchronously with browser primitives so provenance IDs remain
 * deterministic in both browser and Node runtimes.
 */
const SHA256_ROUND_CONSTANTS = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const SHA256_INITIAL_STATE = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

function rotateRight(value: number, amount: number): number {
  return (value >>> amount) | (value << (32 - amount));
}

/**
 * Returns the full 64-character SHA-256 digest of a UTF-8 string.
 * Kept synchronous because stable IDs are generated throughout the editing and render pipelines.
 */
export function deterministicHexHash(input: string): string {
  const message = new TextEncoder().encode(input);
  const paddedLength = Math.ceil((message.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(message);
  padded[message.length] = 0x80;

  const bitLength = message.length * 8;
  const bitLengthHigh = Math.floor(bitLength / 0x100000000);
  const bitLengthLow = bitLength >>> 0;
  const lengthOffset = paddedLength - 8;
  padded[lengthOffset] = (bitLengthHigh >>> 24) & 0xff;
  padded[lengthOffset + 1] = (bitLengthHigh >>> 16) & 0xff;
  padded[lengthOffset + 2] = (bitLengthHigh >>> 8) & 0xff;
  padded[lengthOffset + 3] = bitLengthHigh & 0xff;
  padded[lengthOffset + 4] = (bitLengthLow >>> 24) & 0xff;
  padded[lengthOffset + 5] = (bitLengthLow >>> 16) & 0xff;
  padded[lengthOffset + 6] = (bitLengthLow >>> 8) & 0xff;
  padded[lengthOffset + 7] = bitLengthLow & 0xff;

  const state = new Uint32Array(SHA256_INITIAL_STATE);
  const words = new Uint32Array(64);

  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      const index = offset + i * 4;
      words[i] =
        (padded[index] << 24) |
        (padded[index + 1] << 16) |
        (padded[index + 2] << 8) |
        padded[index + 3];
    }

    for (let i = 16; i < 64; i += 1) {
      const x = words[i - 15];
      const y = words[i - 2];
      const sigma0 = rotateRight(x, 7) ^ rotateRight(x, 18) ^ (x >>> 3);
      const sigma1 = rotateRight(y, 17) ^ rotateRight(y, 19) ^ (y >>> 10);
      words[i] = (words[i - 16] + sigma0 + words[i - 7] + sigma1) >>> 0;
    }

    let a = state[0];
    let b = state[1];
    let c = state[2];
    let d = state[3];
    let e = state[4];
    let f = state[5];
    let g = state[6];
    let h = state[7];

    for (let i = 0; i < 64; i += 1) {
      const sum1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
      const choose = (e & f) ^ (~e & g);
      const temp1 = (h + sum1 + choose + SHA256_ROUND_CONSTANTS[i] + words[i]) >>> 0;
      const sum0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
      const majority = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (sum0 + majority) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    state[0] = (state[0] + a) >>> 0;
    state[1] = (state[1] + b) >>> 0;
    state[2] = (state[2] + c) >>> 0;
    state[3] = (state[3] + d) >>> 0;
    state[4] = (state[4] + e) >>> 0;
    state[5] = (state[5] + f) >>> 0;
    state[6] = (state[6] + g) >>> 0;
    state[7] = (state[7] + h) >>> 0;
  }

  return Array.from(state, (word) => word.toString(16).padStart(8, '0')).join('');
}

export function buildDeterministicProposalId(params: {
  readonly projectId: string;
  readonly sourceAudioHash: string;
  readonly sourceRevision?: string;
  readonly transcriptVersion: string;
  readonly eventIds: readonly string[];
  readonly operation: string;
  readonly startSample: number | null;
  readonly endSample: number | null;
}): string {
  const key = [
    params.projectId,
    params.sourceAudioHash,
    params.sourceRevision ?? params.sourceAudioHash,
    params.transcriptVersion,
    [...params.eventIds].sort().join(','),
    params.operation,
    String(params.startSample ?? 'na'),
    String(params.endSample ?? 'na'),
  ].join('|');
  return `prop_${deterministicHexHash(key)}`;
}

export function buildDeterministicEdlId(context: EdlSourceContext): string {
  const key = [
    context.projectId,
    context.sourceAudioId,
    context.sourceAudioHash,
    context.sourceRevision ?? context.sourceAudioHash,
    context.transcriptVersion,
    String(context.sampleRate),
  ].join('|');
  return `edl_${deterministicHexHash(key)}`;
}

/**
 * Deeply freezes an object graph so EDL snapshots cannot be mutated in-place.
 */
export function deepFreeze<T>(value: T): Readonly<T> {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Object.isFrozen(value)) {
    return value;
  }
  Object.freeze(value);
  for (const key of Object.keys(value as Record<string, unknown>)) {
    const child = (value as Record<string, unknown>)[key];
    if (child !== null && typeof child === 'object') {
      deepFreeze(child);
    }
  }
  return value;
}

export interface ProvenanceStalenessCheck {
  readonly isStale: boolean;
  readonly reasons: readonly string[];
}

/**
 * Checks whether a proposal's provenance still matches the active source audio, transcript,
 * alignment, and event detector versions.
 */
export function checkProposalProvenanceStaleness(
  proposal: EditProposal,
  current: {
    readonly sourceAudioHash?: string;
    readonly sourceAudioId?: string;
    readonly transcriptVersion?: string;
    readonly alignmentVersion?: string;
    readonly eventDetectorVersion?: string;
  },
): ProvenanceStalenessCheck {
  const reasons: string[] = [];

  if (
    current.sourceAudioHash !== undefined &&
    proposal.sourceAudioHash !== current.sourceAudioHash
  ) {
    reasons.push(
      `Source audio hash mismatch: proposal=${proposal.sourceAudioHash}, active=${current.sourceAudioHash}.`,
    );
  }
  if (
    current.sourceAudioId !== undefined &&
    proposal.sourceAudioId !== current.sourceAudioId
  ) {
    reasons.push(
      `Source audio ID mismatch: proposal=${proposal.sourceAudioId}, active=${current.sourceAudioId}.`,
    );
  }
  if (
    current.transcriptVersion !== undefined &&
    proposal.transcriptVersion !== current.transcriptVersion
  ) {
    reasons.push(
      `Transcript version mismatch: proposal=${proposal.transcriptVersion}, active=${current.transcriptVersion}.`,
    );
  }
  if (
    current.alignmentVersion !== undefined &&
    proposal.alignmentVersion !== current.alignmentVersion
  ) {
    reasons.push(
      `Alignment version mismatch: proposal=${String(proposal.alignmentVersion ?? 'none')}, active=${current.alignmentVersion}.`,
    );
  }
  if (
    current.eventDetectorVersion !== undefined &&
    proposal.eventDetectorVersion !== current.eventDetectorVersion
  ) {
    reasons.push(
      `Event detector version mismatch: proposal=${proposal.eventDetectorVersion}, active=${current.eventDetectorVersion}.`,
    );
  }

  return {
    isStale: reasons.length > 0,
    reasons,
  };
}

function canonicalizeForSerialization(value: unknown): unknown {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeForSerialization(item));
  }
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const v = (value as Record<string, unknown>)[key];
    if (v !== undefined) {
      sorted[key] = canonicalizeForSerialization(v);
    }
  }
  return sorted;
}

/**
 * Deterministic canonical JSON serialization for an EDL snapshot.
 * Strictly forbids storing raw PCM / audio blobs inside the EDL.
 */
export function serializeEdlSnapshot(edl: EditDecisionListSnapshot): string {
  const record = edl as unknown as Record<string, unknown>;
  if ('pcmMono' in record || 'audioBuffer' in record || 'rawAudio' in record) {
    throw new Error('INVALID_SERIALIZATION: Raw audio must never be embedded inside an EDL.');
  }
  return JSON.stringify(canonicalizeForSerialization(edl), null, 2);
}

export interface EdlDeserializationResult {
  readonly ok: boolean;
  readonly snapshot: EditDecisionListSnapshot | null;
  readonly failures: readonly EditValidationFailure[];
}

/**
 * Parses and validates a serialized EDL snapshot JSON string into an immutable snapshot.
 */
export function deserializeEdlSnapshot(serializedJson: string): EdlDeserializationResult {
  const failures: EditValidationFailure[] = [];

  if (typeof serializedJson !== 'string' || serializedJson.trim().length === 0) {
    failures.push({
      code: 'INVALID_SERIALIZATION',
      severity: 'ERROR',
      message: 'Serialized EDL payload is empty or not a string.',
      actionableFix: 'Provide a non-empty JSON string generated by serializeEdlSnapshot().',
    });
    return { ok: false, snapshot: null, failures };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(serializedJson);
  } catch (err) {
    failures.push({
      code: 'INVALID_SERIALIZATION',
      severity: 'ERROR',
      message: `Failed to parse EDL JSON: ${err instanceof Error ? err.message : String(err)}`,
      actionableFix: 'Fix malformed JSON or regenerate EDL from source speech events.',
    });
    return { ok: false, snapshot: null, failures };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    failures.push({
      code: 'INVALID_SERIALIZATION',
      severity: 'ERROR',
      message: 'Deserialized EDL root must be a JSON object.',
      actionableFix: 'Ensure the stored artifact is a valid EditDecisionListSnapshot object.',
    });
    return { ok: false, snapshot: null, failures };
  }

  const obj = parsed as Record<string, unknown>;

  if ('pcmMono' in obj || 'audioBuffer' in obj || 'rawAudio' in obj) {
    failures.push({
      code: 'INVALID_SERIALIZATION',
      severity: 'ERROR',
      message: 'EDL snapshot illegally contains embedded raw audio fields.',
      actionableFix: 'Strip raw audio buffers; EDL must store metadata and coordinates only.',
    });
  }

  if (obj.edlSchemaVersion !== EDL_SCHEMA_VERSION) {
    failures.push({
      code: 'INCOMPATIBLE_EDL_VERSION',
      severity: 'ERROR',
      message: `Incompatible EDL schema version "${String(obj.edlSchemaVersion)}"; expected "${EDL_SCHEMA_VERSION}".`,
      actionableFix: 'Migrate or regenerate the EDL using the current EditDecisionEngine.',
    });
  }

  if (typeof obj.projectId !== 'string' || obj.projectId.trim().length === 0) {
    failures.push({
      code: 'MISSING_SOURCE_IDENTITY',
      severity: 'ERROR',
      message: 'EDL snapshot is missing a valid projectId.',
      actionableFix: 'Attach a valid projectId before persisting the EDL.',
    });
  }

  if (typeof obj.sourceAudioHash !== 'string' || obj.sourceAudioHash.trim().length === 0) {
    failures.push({
      code: 'MISSING_SOURCE_IDENTITY',
      severity: 'ERROR',
      message: 'EDL snapshot is missing sourceAudioHash.',
      actionableFix: 'Compute and store the SHA-256 / content hash of the source audio asset.',
    });
  }

  if (typeof obj.transcriptVersion !== 'string' || obj.transcriptVersion.trim().length === 0) {
    failures.push({
      code: 'MISSING_TRANSCRIPT_VERSION',
      severity: 'ERROR',
      message: 'EDL snapshot is missing transcriptVersion.',
      actionableFix: 'Include the exact transcript version used to create the EDL.',
    });
  }

  if (!Array.isArray(obj.proposals) || !Array.isArray(obj.conflicts) || !Array.isArray(obj.decisionHistory)) {
    failures.push({
      code: 'INVALID_SERIALIZATION',
      severity: 'ERROR',
      message: 'EDL snapshot must contain arrays for proposals, conflicts, and decisionHistory.',
      actionableFix: 'Repair corrupted EDL structure or regenerate from source events.',
    });
  }

  if (failures.length > 0) {
    return { ok: false, snapshot: null, failures };
  }

  return {
    ok: true,
    snapshot: deepFreeze(obj as unknown as EditDecisionListSnapshot),
    failures: [],
  };
}

/**
 * Persists an EDL snapshot through a local storage adapter if available.
 * Honestly exposes PERSISTENCE_UNAVAILABLE rather than pretending durability when unavailable.
 */
export async function persistEdlSnapshotLocally(
  edl: EditDecisionListSnapshot,
  storageAdapter?: EdlStorageAdapter | null,
): Promise<{
  readonly snapshot: EditDecisionListSnapshot;
  readonly persistenceStatus: EdlPersistenceStatus;
  readonly persistenceNote: string;
}> {
  if (!storageAdapter) {
    const note =
      'No durable local storage adapter was supplied; EDL remains in memory only (PERSISTENCE_UNAVAILABLE).';
    const updated = deepFreeze({
      ...edl,
      persistenceStatus: 'PERSISTENCE_UNAVAILABLE' as const,
      persistenceNote: note,
    });
    return {
      snapshot: updated,
      persistenceStatus: 'PERSISTENCE_UNAVAILABLE',
      persistenceNote: note,
    };
  }

  try {
    const json = serializeEdlSnapshot(edl);
    await storageAdapter.saveEdlJson(edl.edlId, json);
    const note = `EDL ${edl.edlId} v${edl.edlVersion} serialized and persisted to local storage.`;
    const updated = deepFreeze({
      ...edl,
      persistenceStatus: 'PERSISTED_LOCAL' as const,
      persistenceNote: note,
    });
    return {
      snapshot: updated,
      persistenceStatus: 'PERSISTED_LOCAL',
      persistenceNote: note,
    };
  } catch (err) {
    const note = `Local EDL persistence failed (${err instanceof Error ? err.message : String(err)}); snapshot is NOT durably saved.`;
    const updated = deepFreeze({
      ...edl,
      persistenceStatus: 'PERSISTENCE_UNAVAILABLE' as const,
      persistenceNote: note,
    });
    return {
      snapshot: updated,
      persistenceStatus: 'PERSISTENCE_UNAVAILABLE',
      persistenceNote: note,
    };
  }
}

export interface DurableEditJournalEntry {
  readonly schemaVersion: string;
  readonly transactionId: string;
  readonly projectId: string;
  readonly sourceAssetId: string;
  readonly sourceAudioHash: string;
  readonly operationType: 'WORD_DELETE' | 'WORD_RESTORE' | 'BATCH_DELETE';
  readonly decisionId: string | null;
  readonly tokenIds: readonly string[];
  readonly previousRevision: number;
  readonly newRevision: number;
  readonly snapshotId: string | null;
  readonly snapshotDigest: string | null;
  readonly payloadDigest: string;
  readonly createdAtMs: number;
  readonly provenance: 'USER' | 'SYSTEM';
  readonly validationStatus: 'VALID' | 'INVALID';
}

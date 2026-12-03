import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface ShahabEvidenceEventInput {
  readonly missionId: string;
  readonly taskId: string;
  readonly eventType: string;
  readonly oldValue: unknown;
  readonly newValue: unknown;
  readonly measurementValue: number | null;
  readonly measurementUnit: string;
  readonly measurementMethod: string;
  readonly evidenceSource: string;
  readonly artifactRef: string;
  readonly modelRevision: string;
  readonly sha256: string | null;
  readonly environmentId: string;
  readonly verificationStatus: 'VERIFIED' | 'PARTIALLY_VERIFIED' | 'BLOCKED' | 'FAILED';
}

export interface ShahabEvidenceEventRecord extends ShahabEvidenceEventInput {
  readonly eventId: string;
  readonly timestampUtc: string;
}

export class ShahabEvidenceStore {
  private readonly events: ShahabEvidenceEventRecord[] = [];

  constructor(private readonly storageFilePath?: string) {}

  public appendEvent(input: ShahabEvidenceEventInput): ShahabEvidenceEventRecord {
    const record: ShahabEvidenceEventRecord = {
      ...input,
      eventId: `shev_${crypto.randomBytes(6).toString('hex')}`,
      timestampUtc: new Date().toISOString(),
    };
    this.events.push(record);
    if (this.storageFilePath) {
      try {
        fs.mkdirSync(path.dirname(this.storageFilePath), { recursive: true });
        fs.appendFileSync(this.storageFilePath, `${JSON.stringify(record)}\n`, 'utf8');
      } catch {
        // Non-fatal if persistence path is read-only
      }
    }
    return record;
  }

  public listEvents(): readonly ShahabEvidenceEventRecord[] {
    return [...this.events];
  }

  public clear(): void {
    this.events.length = 0;
  }
}

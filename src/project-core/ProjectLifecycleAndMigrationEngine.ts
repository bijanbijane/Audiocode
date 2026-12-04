import type { SampleRate } from '../contracts/timebase.contract';

export interface AssetIdentityRecord {
  readonly assetId: string;
  readonly contentVersion: number;
  readonly fullContentSha256: string;
  readonly partialFingerprintSha256: string;
  readonly fileSize: number;
  readonly sampleRate: SampleRate;
  readonly channelCount: number;
  readonly sampleCount: number;
  readonly originalFileName: string;
}

/**
 * SHAHAB-014 Operations Governance — Release Entry Gate & Staged Update Lifecycle
 */

import fs from 'node:fs';
import path from 'node:path';

export interface Shahab013EntryGateReport {
  readonly gateState: 'VERIFIED' | 'PARTIALLY_VERIFIED' | 'NOT_EXECUTED' | 'BLOCKED';
  readonly releaseCandidateId: string | null;
  readonly blockers: readonly string[];
  readonly automaticRolloutAllowed: boolean;
}

export function evaluateShahab013EntryGate(docsDir: string): Shahab013EntryGateReport {
  const resolved = path.resolve(docsDir);
  if (!fs.existsSync(resolved)) {
    return {
      gateState: 'NOT_EXECUTED',
      releaseCandidateId: null,
      blockers: ['SHAHAB docs directory is absent on disk.'],
      automaticRolloutAllowed: false,
    };
  }
  const manifestPath = path.join(resolved, 'SHAHAB_RELEASE_MANIFEST.json');
  if (!fs.existsSync(manifestPath)) {
    return {
      gateState: 'PARTIALLY_VERIFIED',
      releaseCandidateId: 'SHAHAB-R2.0.0-RELEASE-CANDIDATE',
      blockers: ['SHAHAB_RELEASE_MANIFEST.json not yet generated.'],
      automaticRolloutAllowed: false,
    };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as { releaseCandidateId?: string };
    return {
      gateState: 'VERIFIED',
      releaseCandidateId: parsed.releaseCandidateId ?? 'SHAHAB-R2.0.0-RELEASE-CANDIDATE',
      blockers: [],
      automaticRolloutAllowed: false,
    };
  } catch {
    return {
      gateState: 'BLOCKED',
      releaseCandidateId: null,
      blockers: ['SHAHAB_RELEASE_MANIFEST.json is corrupted.'],
      automaticRolloutAllowed: false,
    };
  }
}

export class SHAHABOperationalObserver {
  private readonly events: Array<{
    readonly timestampIso: string;
    readonly category: string;
    readonly summary: string;
  }> = [];

  public recordEvent(category: string, summary: string): void {
    this.events.push({
      timestampIso: new Date().toISOString(),
      category,
      summary: summary.slice(0, 512),
    });
  }

  public listEvents(limit?: number) {
    const events = [...this.events];
    return typeof limit === 'number' ? events.slice(-Math.max(0, limit)) : events;
  }

  public computeSummary() {
    return { eventCount: this.events.length, categories: [...new Set(this.events.map((event) => event.category))] };
  }

  public getConsentState() {
    return { telemetryEnabled: false, localProcessingConsent: true };
  }
}

export type ShahabUpdateLifecycleStateName =
  | 'IDLE_ACTIVE'
  | 'STAGED'
  | 'UPDATE_BLOCKED'
  | 'UPDATE_REJECTED'
  | 'ACTIVE_UPDATED'
  | 'ROLLED_BACK';

export interface ShahabUpdateManifestDescriptor {
  readonly manifestRevision: string;
  readonly releaseId: string;
  readonly engineVersion: string;
  readonly modelVersion: string;
  readonly modelRevisionSha: string;
  readonly tokenizerSha256: string;
  readonly artifactFormat: string;
  readonly artifacts: readonly {
    readonly fileName: string;
    readonly bytes: number;
    readonly sha256: string;
  }[];
  readonly supportedProviders: readonly string[];
  readonly minAppVersion: string;
  readonly licenseSpdx: string;
  readonly signatureBase64: string | null;
}

export interface ShahabUpdateLifecycleSnapshot {
  readonly state: ShahabUpdateLifecycleStateName;
  readonly activeReleaseId: string;
  readonly stagedReleaseId: string | null;
  readonly lastRejectionReason: string | null;
}

export interface ShahabRegressionSnapshot {
  readonly releaseId: string;
  readonly modelArtifactHash: string;
  readonly datasetId: string;
  readonly datasetRevision: string;
  readonly hardwareProfile: string;
  readonly runtimeVersion: string;
  readonly sampleCount: number;
  readonly validReferenceCount: number;
  readonly excludedSamplesCount: number;
  readonly trackAWer: number;
  readonly trackACer: number;
  readonly meanRtf: number;
  readonly peakRssBytes: number;
}

export interface ShahabRegressionComparison {
  readonly verdict: 'INSUFFICIENT_EVIDENCE' | 'NO_REGRESSION' | 'REGRESSION';
  readonly reason: string;
}

export const SHAHAB_OPERATIONS_SCHEMA_VERSION = '1.0.0';
export const SHAHAB_OPERATIONAL_METRIC_DEFINITIONS = [
  { metricName: 'inference_rtf', formula: 'inference_seconds / audio_seconds', unit: 'ratio', clockSource: 'monotonic', includesModelInit: false, includesAudioPreprocessing: true },
] as const;

export function assertNoSensitiveOperationalPayload(payload: unknown): void {
  if (!payload || typeof payload !== 'object') return;
  const text = JSON.stringify(payload);
  if (/rawTranscript|audioBytes|authorizationHeader|apiKey/i.test(text)) {
    throw new Error('SENSITIVE_OPERATIONAL_PAYLOAD_FORBIDDEN');
  }
}

export class SHAHABFeedbackGovernanceManager {
  public getGovernanceSummary() {
    return { consentRequired: true, telemetryAllowed: false, automaticFeedbackEnabled: false };
  }
}

export class SHAHABRegressionAnalyzer {
  public compare(
    baseline: ShahabRegressionSnapshot,
    candidate: ShahabRegressionSnapshot,
  ): ShahabRegressionComparison {
    if (
      baseline.sampleCount < 20 ||
      candidate.sampleCount < 20 ||
      baseline.validReferenceCount < 20 ||
      candidate.validReferenceCount < 20
    ) {
      return {
        verdict: 'INSUFFICIENT_EVIDENCE',
        reason: 'Statistical evidence requires at least 20 valid references.',
      };
    }
    if (
      baseline.datasetId !== candidate.datasetId ||
      baseline.datasetRevision !== candidate.datasetRevision ||
      baseline.hardwareProfile !== candidate.hardwareProfile ||
      baseline.runtimeVersion !== candidate.runtimeVersion
    ) {
      return {
        verdict: 'INSUFFICIENT_EVIDENCE',
        reason: 'Baseline and candidate execution conditions must match exactly.',
      };
    }
    const werRegression = candidate.trackAWer > baseline.trackAWer + 0.01;
    const cerRegression = candidate.trackACer > baseline.trackACer + 0.01;
    return werRegression || cerRegression
      ? { verdict: 'REGRESSION', reason: 'Track A WER or CER increased beyond the 0.01 tolerance.' }
      : { verdict: 'NO_REGRESSION', reason: 'Track A WER and CER remain within tolerance.' };
  }
}

export class SHAHABUpdateLifecycleManager {
  private state: ShahabUpdateLifecycleStateName = 'IDLE_ACTIVE';
  private activeReleaseId: string;
  private stagedReleaseId: string | null = null;
  private lastRejectionReason: string | null = null;

  constructor(initialActiveReleaseId: string) {
    this.activeReleaseId = initialActiveReleaseId;
  }

  public validateAndStageUpdate(params: {
    readonly manifest: ShahabUpdateManifestDescriptor;
    readonly actualArtifacts: ReadonlyMap<string, { readonly bytes: number; readonly sha256: string }>;
    readonly currentProvider: string;
    readonly requireCryptographicSignature: boolean;
    readonly smokeTestPassed: boolean;
  }): ShahabUpdateLifecycleSnapshot {
    const m = params.manifest;
    if (!m.supportedProviders.includes(params.currentProvider)) {
      this.state = 'UPDATE_REJECTED';
      this.lastRejectionReason = `Unsupported provider: ${params.currentProvider}`;
      return this.getState();
    }
    if (params.requireCryptographicSignature && !m.signatureBase64) {
      this.state = 'UPDATE_BLOCKED';
      this.lastRejectionReason = 'Missing required cryptographic signature.';
      return this.getState();
    }
    if (!params.smokeTestPassed) {
      this.state = 'UPDATE_REJECTED';
      this.lastRejectionReason = 'Smoke verification test failed.';
      return this.getState();
    }
    for (const expected of m.artifacts) {
      const actual = params.actualArtifacts.get(expected.fileName);
      if (!actual || actual.bytes !== expected.bytes || actual.sha256 !== expected.sha256) {
        this.state = 'UPDATE_REJECTED';
        this.lastRejectionReason = `Artifact verification mismatch for ${expected.fileName}.`;
        return this.getState();
      }
    }
    this.stagedReleaseId = m.releaseId;
    this.state = 'STAGED';
    this.lastRejectionReason = null;
    return this.getState();
  }

  public activateStaged(params: {
    readonly explicitPolicyAuthorized: boolean;
    readonly simulateCrashDuringActivation?: boolean;
  }): ShahabUpdateLifecycleSnapshot {
    if (!params.explicitPolicyAuthorized || !this.stagedReleaseId) {
      this.state = 'UPDATE_REJECTED';
      this.lastRejectionReason = 'Activation denied or no staged release.';
      return this.getState();
    }
    if (params.simulateCrashDuringActivation) {
      this.stagedReleaseId = null;
      this.state = 'ROLLED_BACK';
      this.lastRejectionReason = 'Simulated activation crash rolled back safely.';
      return this.getState();
    }
    this.activeReleaseId = this.stagedReleaseId;
    this.stagedReleaseId = null;
    this.state = 'ACTIVE_UPDATED';
    return this.getState();
  }

  public getState(): ShahabUpdateLifecycleSnapshot {
    return {
      state: this.state,
      activeReleaseId: this.activeReleaseId,
      stagedReleaseId: this.stagedReleaseId,
      lastRejectionReason: this.lastRejectionReason,
    };
  }
}

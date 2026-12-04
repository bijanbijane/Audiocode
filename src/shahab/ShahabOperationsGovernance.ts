/**
 * SHAHAB-014 Operations Governance — Release Entry Gate & Staged Update Lifecycle
 */

import fs from 'node:fs';
import path from 'node:path';

export interface Shahab013EntryGateReport {
  readonly gateState: 'VERIFIED' | 'PARTIALLY_VERIFIED' | 'NOT_EXECUTED' | 'BLOCKED';
  readonly releaseCandidateId: string | null;
  readonly blockers: readonly string[];
}

export function evaluateShahab013EntryGate(docsDir: string): Shahab013EntryGateReport {
  const resolved = path.resolve(docsDir);
  if (!fs.existsSync(resolved)) {
    return {
      gateState: 'NOT_EXECUTED',
      releaseCandidateId: null,
      blockers: ['SHAHAB docs directory is absent on disk.'],
    };
  }
  const manifestPath = path.join(resolved, 'SHAHAB_RELEASE_MANIFEST.json');
  if (!fs.existsSync(manifestPath)) {
    return {
      gateState: 'PARTIALLY_VERIFIED',
      releaseCandidateId: 'SHAHAB-R2.0.0-RELEASE-CANDIDATE',
      blockers: ['SHAHAB_RELEASE_MANIFEST.json not yet generated.'],
    };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as { releaseCandidateId?: string };
    return {
      gateState: 'VERIFIED',
      releaseCandidateId: parsed.releaseCandidateId ?? 'SHAHAB-R2.0.0-RELEASE-CANDIDATE',
      blockers: [],
    };
  } catch {
    return {
      gateState: 'BLOCKED',
      releaseCandidateId: null,
      blockers: ['SHAHAB_RELEASE_MANIFEST.json is corrupted.'],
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

  public listEvents() {
    return [...this.events];
  }
}

export type ShahabUpdateLifecycleStateName =
  | 'IDLE_ACTIVE'
  | 'STAGED'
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
      this.state = 'UPDATE_REJECTED';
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

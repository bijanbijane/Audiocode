export interface SpeechAiThreatEntry {
  readonly threatId: string;
  readonly category: string;
  readonly title: string;
  readonly severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  readonly likelihood: number;
  readonly impact: number;
  readonly implementedControl: string;
  readonly residualRisk: string;
}

export interface SpeechSecurityIncidentPlaybook {
  readonly playbookId: string;
  readonly severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  readonly title: string;
  readonly immediateContainmentSteps: readonly string[];
}

export interface PrivacyRetentionPolicy {
  readonly rawAudioTtlDays: number;
  readonly intermediateChunksTtlHours: number;
  readonly rawTranscriptTtlDays: number;
  readonly redactedTranscriptTtlDays: number;
  readonly securityLogsTtlDays: number;
  readonly externalApiTransferAllowed: boolean;
  readonly allowedResidencyRegion: string;
}

export interface RemoteUrlPolicy {
  readonly remoteFetchEnabled: boolean;
  readonly allowedProtocols: readonly string[];
  readonly blockPrivateCidrs: boolean;
}

export interface RobustnessFamilyMetric {
  readonly familyId: string;
  readonly familyLabel: string;
  readonly faCerPercent: number | null;
  readonly enCerPercent: number | null;
  readonly codeSwitchCerPercent: number | null;
  readonly relativeDegradationVsCleanPct: number;
  readonly emptyTranscriptRatePct: number;
  readonly medianTimestampDriftMs: number;
}

export interface AdversarialRobustnessReport {
  readonly explicitLimitations: readonly string[];
  readonly summaryWithoutBlendedScore: {
    readonly cleanOverallCerPct: number;
    readonly worstDegradationCerPct: number;
  };
  readonly familyMetrics: readonly RobustnessFamilyMetric[];
}

export interface RedTeamFinding {
  readonly testId: string;
  readonly attackVector: string;
  readonly observedOutcome: string;
  readonly defended: boolean;
}

export interface RedTeamGroupResult {
  readonly groupCode: string;
  readonly groupTitle: string;
  readonly passedChecks: number;
  readonly totalChecks: number;
  readonly status: 'PASS' | 'FAIL';
  readonly findings: readonly RedTeamFinding[];
}

export interface RedactedTranscriptDerivative {
  readonly derivativeId: string;
  readonly tenantId: string;
  readonly recordingId: string;
  readonly redactedText: string;
  readonly originalSha256: string;
  readonly redactionsApplied: number;
  readonly createdAtIso: string;
}

export interface DeletionCascadeReport {
  readonly deletionId: string;
  readonly tenantId: string;
  readonly recordingId: string;
  readonly purgedStores: readonly string[];
  readonly executedAtIso: string;
}

export interface SecurityAuditEvent {
  readonly eventId: string;
  readonly tenantId: string;
  readonly eventType: string;
  readonly sanitizedSummary: string;
  readonly actionOutcome: 'ALLOWED' | 'BLOCKED' | 'REDACTED' | 'PURGED';
  readonly timestampIso: string;
}

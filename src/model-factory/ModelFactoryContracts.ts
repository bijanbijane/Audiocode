/**
 * PHASE 13 — MODEL FACTORY & MLOPS CONTRACTS
 */

export type ResourceClass = 'G0_CPU_ONLY' | 'GPU_MEDIUM' | 'GPU_LARGE';
export type ReproducibilityLevel = 'DETERMINISTIC_SEEDED' | 'BEST_EFFORT' | 'BLOCKED';
export type ModelLifecycleStatus = 'RESEARCH' | 'CANDIDATE' | 'VERIFIED' | 'ACTIVE' | 'ROLLED_BACK' | 'ARCHIVED';
export type ServingHealth = 'HEALTHY' | 'DEGRADED' | 'FAILED';

export interface MlExperimentRecord {
  readonly experimentId: string;
  readonly tenantId: string;
  readonly experimentName: string;
  readonly requestedResourceClass: ResourceClass;
  readonly reproducibilityLevel: ReproducibilityLevel;
  readonly hypothesis: {
    readonly proposedChange: string;
    readonly acceptanceCriterion: string;
  };
  readonly configurationHash: string;
  readonly initializationType: string;
  readonly datasetReleaseIds: readonly string[];
  readonly createdAtIso: string;
}

export interface TrainingRunRecord {
  readonly trainingRunId: string;
  readonly tenantId: string;
  readonly experimentId: string;
  readonly status: 'COMPLETED' | 'BLOCKED' | 'FAILED' | 'RUNNING';
  readonly resourceClass: ResourceClass;
  readonly failureCategory?: string;
  readonly failureReason?: string;
  readonly currentStep: number;
  readonly maxSteps: number;
  readonly telemetry: {
    readonly cpuSeconds: number;
    readonly costCategory: 'LOCAL_CPU_ZERO_DOLLAR' | 'CLOUD_GPU';
    readonly estimatedCostUsd: number;
  };
  readonly lossHistory: readonly {
    readonly step: number;
    readonly trainLoss: number;
  }[];
  readonly createdAtIso: string;
}

export interface TrainingCheckpointRecord {
  readonly checkpointId: string;
  readonly tenantId: string;
  readonly trainingRunId: string;
  readonly globalStep: number;
  readonly checkpointType: 'ATOMIC_BEST' | 'PERIODIC' | 'FINAL';
  readonly integrityStatus: 'VERIFIED' | 'CORRUPT';
  readonly validationMetrics: {
    readonly valCerPercent: number;
  };
  readonly artifactHash: string;
  readonly createdAtIso: string;
}

export interface ModelVersionRecord {
  readonly modelVersionId: string;
  readonly tenantId: string;
  readonly modelId: string;
  readonly version: string;
  readonly lifecycleStatus: ModelLifecycleStatus;
  readonly modelCard: {
    readonly intendedUse: string;
  };
  readonly weightsArtifactHash: string;
  readonly licenseMetadata: {
    readonly licenseStatus: 'VERIFIED_PERMISSIVE' | 'VERIFIED_WITH_ATTRIBUTION' | 'RESTRICTED';
  };
  readonly declaredCapabilities: {
    readonly nativeStreamingSupported: boolean;
  };
  readonly tags: readonly string[];
  readonly parentModelVersionId?: string | null;
  readonly createdAtIso: string;
}

export interface ModelEvaluationReport {
  readonly evaluationId: string;
  readonly tenantId: string;
  readonly modelVersionId: string;
  readonly datasetSplit: string;
  readonly overallPromotionGatePassed: boolean;
  readonly coreSlices: readonly {
    readonly sliceName: string;
    readonly status: 'EVALUATED' | 'NO_EVIDENCE';
    readonly normalizedCerPercent?: number;
    readonly sampleCount?: number;
  }[];
  readonly pairedComparisons: readonly {
    readonly metricName: string;
    readonly bootstrapIterations: number;
    readonly baselineMean: number;
    readonly candidateMean: number;
    readonly meanDeltaCandidateMinusBaseline: number;
    readonly ci95Lower: number;
    readonly ci95Upper: number;
    readonly pValueTwoSided: number;
  }[];
}

export interface ModelPackageRecord {
  readonly packageId: string;
  readonly tenantId: string;
  readonly modelVersionId: string;
  readonly format: 'ONNX_INT8' | 'ONNX_FP32';
  readonly packageSha256: string;
  readonly sizeBytes: number;
}

export interface ModelApprovalRecord {
  readonly approvalId: string;
  readonly tenantId: string;
  readonly modelVersionId: string;
  readonly approvedBy: string;
  readonly decision: 'APPROVED' | 'REJECTED';
  readonly approvedAtIso: string;
}

export interface ModelDeploymentRecord {
  readonly deploymentId: string;
  readonly tenantId: string;
  readonly environment: 'LOCAL_STUDIO' | 'STAGING' | 'PRODUCTION';
  readonly strategy: 'ROLLING' | 'CANARY' | 'SHADOW';
  readonly trafficPercentage: number;
  readonly status: 'ACTIVE' | 'ROLLED_BACK' | 'DRAINED';
  readonly servingHealth: ServingHealth;
  readonly modelVersionId: string;
  readonly previousModelVersionId: string | null;
  readonly activePinnedSessions: number;
}

export interface ModelDeploymentEventRecord {
  readonly eventId: string;
  readonly deploymentId: string;
  readonly action: string;
  readonly actorId: string;
  readonly reason: string;
  readonly timestampIso: string;
}

export interface ModelMonitoringSnapshot {
  readonly snapshotId: string;
  readonly deploymentId: string;
  readonly p50LatencyMs: number;
  readonly p95LatencyMs: number;
  readonly errorRatePct: number;
  readonly recordedAtIso: string;
}

export interface OptimizationExperimentRecord {
  readonly optimizationId: string;
  readonly tenantId: string;
  readonly parentModelVersionId: string;
  readonly derivedModelVersionId: string;
  readonly technique: string;
  readonly status: 'COMPLETED' | 'FAILED';
  readonly createdAtIso: string;
}

export interface SandboxMlOpsSummary {
  readonly experiments: MlExperimentRecord[];
  readonly trainingRuns: TrainingRunRecord[];
  readonly checkpoints: TrainingCheckpointRecord[];
  readonly models: ModelVersionRecord[];
  readonly evaluations: ModelEvaluationReport[];
  readonly packages: ModelPackageRecord[];
  readonly approvals: ModelApprovalRecord[];
  readonly deployments: ModelDeploymentRecord[];
  readonly deploymentEvents: ModelDeploymentEventRecord[];
  readonly monitoring: ModelMonitoringSnapshot[];
  readonly optimizations: OptimizationExperimentRecord[];
  readonly routableEngines: Array<{
    readonly engine_id: string;
    readonly engine_name: string;
    readonly model_identifier: string;
    readonly model_revision: string;
    readonly lifecycle_state: string;
  }>;
}

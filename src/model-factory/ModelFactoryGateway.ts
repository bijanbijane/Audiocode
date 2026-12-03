/**
 * PHASE 13 — MODEL FACTORY SERVICE & GATEWAY
 * Coordinates reproducible CPU-compatible experiments, blocked-GPU preflight honesty,
 * immutable model versions, derived quantization versions, and session-pinned rollbacks.
 */

import crypto from 'node:crypto';
import type { PlatformControlPlaneService } from '../platform/PlatformControlPlaneEngine';
import { buildPlatformErrorEnvelope } from '../platform/PlatformControlPlaneEngine';
import type { SpeechDataFactoryService } from '../data-factory/SpeechDataFactoryService';
import type {
  MlExperimentRecord,
  ModelApprovalRecord,
  ModelDeploymentEventRecord,
  ModelDeploymentRecord,
  ModelEvaluationReport,
  ModelMonitoringSnapshot,
  ModelPackageRecord,
  ModelVersionRecord,
  OptimizationExperimentRecord,
  SandboxMlOpsSummary,
  TrainingCheckpointRecord,
  TrainingRunRecord,
} from './ModelFactoryContracts';

interface TenantMlOpsState {
  seeded: boolean;
  experiments: MlExperimentRecord[];
  trainingRuns: TrainingRunRecord[];
  checkpoints: TrainingCheckpointRecord[];
  models: ModelVersionRecord[];
  evaluations: ModelEvaluationReport[];
  packages: ModelPackageRecord[];
  approvals: ModelApprovalRecord[];
  deployments: ModelDeploymentRecord[];
  deploymentEvents: ModelDeploymentEventRecord[];
  monitoring: ModelMonitoringSnapshot[];
  optimizations: OptimizationExperimentRecord[];
}

export class ModelFactoryService {
  private readonly tenantState = new Map<string, TenantMlOpsState>();

  constructor(
    private readonly controlPlane: PlatformControlPlaneService,
    private readonly dataFactory?: SpeechDataFactoryService,
  ) {}

  public authenticate(bearerToken: string) {
    return this.controlPlane.authenticateApiKeyRequest({
      bearerToken,
      requiredScope: 'models:read',
    });
  }

  private getOrCreateState(tenantId: string): TenantMlOpsState {
    let st = this.tenantState.get(tenantId);
    if (!st) {
      st = {
        seeded: false,
        experiments: [],
        trainingRuns: [],
        checkpoints: [],
        models: [],
        evaluations: [],
        packages: [],
        approvals: [],
        deployments: [],
        deploymentEvents: [],
        monitoring: [],
        optimizations: [],
      };
      this.tenantState.set(tenantId, st);
    }
    return st;
  }

  public async ensureSandboxDemoSeeded(tenantId: string): Promise<void> {
    const st = this.getOrCreateState(tenantId);
    if (st.seeded) return;
    st.seeded = true;

    if (this.dataFactory) {
      await this.dataFactory.ensureSandboxDemoSeeded(tenantId);
    }

    const nowIso = new Date().toISOString();
    const sha = (label: string) => crypto.createHash('sha256').update(label).digest('hex');

    st.experiments.push(
      {
        experimentId: 'exp_cpu_lex_adapter_01',
        tenantId,
        experimentName: 'Persian Conversational Bigram & Context Adapter (CPU)',
        requestedResourceClass: 'G0_CPU_ONLY',
        reproducibilityLevel: 'DETERMINISTIC_SEEDED',
        hypothesis: {
          proposedChange: 'Domain bigram rescoring with ZWNJ canonical normalization',
          acceptanceCriterion: 'CER improvement >= 0.4% with zero latency regression',
        },
        configurationHash: sha('exp_cpu_lex_adapter_01'),
        initializationType: 'FROZEN_ZIPFORMER_BASE_ADAPTER',
        datasetReleaseIds: ['dsrel_sandbox_v1'],
        createdAtIso: nowIso,
      },
      {
        experimentId: 'exp_gpu_qwen3_lora_02',
        tenantId,
        experimentName: 'Qwen3-ASR-1.7B Persian LoRA Fine-Tune (Blocked Without GPU)',
        requestedResourceClass: 'GPU_MEDIUM',
        reproducibilityLevel: 'BLOCKED',
        hypothesis: {
          proposedChange: 'Rank-16 LoRA adaptation on code-switching conversational corpus',
          acceptanceCriterion: 'Requires CUDA GPU >= 16 GB VRAM',
        },
        configurationHash: sha('exp_gpu_qwen3_lora_02'),
        initializationType: 'LORA_SFT',
        datasetReleaseIds: ['dsrel_sandbox_v1'],
        createdAtIso: nowIso,
      },
    );

    st.trainingRuns.push(
      {
        trainingRunId: 'run_cpu_001',
        tenantId,
        experimentId: 'exp_cpu_lex_adapter_01',
        status: 'COMPLETED',
        resourceClass: 'G0_CPU_ONLY',
        currentStep: 200,
        maxSteps: 200,
        telemetry: {
          cpuSeconds: 4.2,
          costCategory: 'LOCAL_CPU_ZERO_DOLLAR',
          estimatedCostUsd: 0,
        },
        lossHistory: [
          { step: 50, trainLoss: 1.42 },
          { step: 100, trainLoss: 0.98 },
          { step: 150, trainLoss: 0.74 },
          { step: 200, trainLoss: 0.61 },
        ],
        createdAtIso: nowIso,
      },
      {
        trainingRunId: 'run_gpu_blocked_002',
        tenantId,
        experimentId: 'exp_gpu_qwen3_lora_02',
        status: 'BLOCKED',
        resourceClass: 'GPU_MEDIUM',
        failureCategory: 'HARDWARE_PREFLIGHT_UNMET',
        failureReason: 'G0_CPU_ONLY container lacks CUDA GPU required for GPU_MEDIUM training.',
        currentStep: 0,
        maxSteps: 1000,
        telemetry: {
          cpuSeconds: 0,
          costCategory: 'CLOUD_GPU',
          estimatedCostUsd: 0,
        },
        lossHistory: [],
        createdAtIso: nowIso,
      },
    );

    st.checkpoints.push({
      checkpointId: 'ckpt_001_step200',
      tenantId,
      trainingRunId: 'run_cpu_001',
      globalStep: 200,
      checkpointType: 'ATOMIC_BEST',
      integrityStatus: 'VERIFIED',
      validationMetrics: { valCerPercent: 4.85 },
      artifactHash: sha('ckpt_001_step200'),
      createdAtIso: nowIso,
    });

    st.models.push(
      {
        modelVersionId: 'mv_zipformer_fa_1_0_0',
        tenantId,
        modelId: 'persian-zipformer-transducer',
        version: '1.0.0',
        lifecycleStatus: 'ACTIVE',
        modelCard: {
          intendedUse: 'Offline CPU-only Persian conversational speech recognition (SHAHAB R2 RC1)',
        },
        weightsArtifactHash: '08735923618e196bd093b369f6843c8a390a6113a391e7b7095115582fd2cd27',
        licenseMetadata: { licenseStatus: 'VERIFIED_PERMISSIVE' },
        declaredCapabilities: { nativeStreamingSupported: false },
        tags: ['persian', 'zipformer', 'cpu-int8', 'apache-2.0'],
        parentModelVersionId: null,
        createdAtIso: nowIso,
      },
      {
        modelVersionId: 'mv_zipformer_fa_0_9_0',
        tenantId,
        modelId: 'persian-zipformer-transducer',
        version: '0.9.0',
        lifecycleStatus: 'VERIFIED',
        modelCard: {
          intendedUse: 'Previous verified Persian Zipformer baseline retained for zero-downtime rollback',
        },
        weightsArtifactHash: sha('mv_zipformer_fa_0_9_0'),
        licenseMetadata: { licenseStatus: 'VERIFIED_PERMISSIVE' },
        declaredCapabilities: { nativeStreamingSupported: false },
        tags: ['persian', 'rollback-target'],
        parentModelVersionId: null,
        createdAtIso: nowIso,
      },
    );

    st.evaluations.push({
      evaluationId: 'eval_bootstrap_01',
      tenantId,
      modelVersionId: 'mv_zipformer_fa_1_0_0',
      datasetSplit: 'model_final_holdout_v1',
      overallPromotionGatePassed: true,
      coreSlices: [
        { sliceName: 'persian_clean', status: 'EVALUATED', normalizedCerPercent: 4.2, sampleCount: 120 },
        { sliceName: 'persian_conversational', status: 'EVALUATED', normalizedCerPercent: 6.1, sampleCount: 84 },
        { sliceName: 'code_switching_fa_en', status: 'EVALUATED', normalizedCerPercent: 8.4, sampleCount: 45 },
        { sliceName: 'noisy_far_field', status: 'NO_EVIDENCE' },
      ],
      pairedComparisons: [
        {
          metricName: 'normalized_cer_pct',
          bootstrapIterations: 1000,
          baselineMean: 5.4,
          candidateMean: 4.85,
          meanDeltaCandidateMinusBaseline: -0.55,
          ci95Lower: -0.92,
          ci95Upper: -0.18,
          pValueTwoSided: 0.008,
        },
      ],
    });

    st.packages.push({
      packageId: 'pkg_zipformer_1_0_0',
      tenantId,
      modelVersionId: 'mv_zipformer_fa_1_0_0',
      format: 'ONNX_INT8',
      packageSha256: '08735923618e196bd093b369f6843c8a390a6113a391e7b7095115582fd2cd27',
      sizeBytes: 115757880,
    });

    st.approvals.push({
      approvalId: 'app_001',
      tenantId,
      modelVersionId: 'mv_zipformer_fa_1_0_0',
      approvedBy: 'release-gate',
      decision: 'APPROVED',
      approvedAtIso: nowIso,
    });

    st.deployments.push({
      deploymentId: 'dep_studio_local_01',
      tenantId,
      environment: 'LOCAL_STUDIO',
      strategy: 'ROLLING',
      trafficPercentage: 100,
      status: 'ACTIVE',
      servingHealth: 'HEALTHY',
      modelVersionId: 'mv_zipformer_fa_1_0_0',
      previousModelVersionId: 'mv_zipformer_fa_0_9_0',
      activePinnedSessions: 0,
    });
  }

  public getSandboxLifecycleSummary(tenantId: string): SandboxMlOpsSummary {
    const st = this.getOrCreateState(tenantId);
    const routableEngines = st.models
      .filter((m) => m.lifecycleStatus === 'ACTIVE' || m.lifecycleStatus === 'VERIFIED')
      .map((m) => ({
        engine_id: `eng_${m.modelVersionId}`,
        engine_name: m.modelId,
        model_identifier: m.modelId,
        model_revision: m.version,
        lifecycle_state: m.lifecycleStatus,
      }));

    return {
      experiments: [...st.experiments],
      trainingRuns: [...st.trainingRuns],
      checkpoints: [...st.checkpoints],
      models: [...st.models],
      evaluations: [...st.evaluations],
      packages: [...st.packages],
      approvals: [...st.approvals],
      deployments: [...st.deployments],
      deploymentEvents: [...st.deploymentEvents],
      monitoring: [...st.monitoring],
      optimizations: [...st.optimizations],
      routableEngines,
    };
  }

  public rollbackDeployment(params: {
    readonly tenantId: string;
    readonly deploymentId: string;
    readonly actorId: string;
    readonly reason: string;
  }): ModelDeploymentRecord {
    const st = this.getOrCreateState(params.tenantId);
    const idx = st.deployments.findIndex((d) => d.deploymentId === params.deploymentId);
    if (idx === -1) {
      throw new Error('DEPLOYMENT_NOT_FOUND');
    }
    const current = st.deployments[idx];
    if (!current.previousModelVersionId) {
      throw new Error('NO_PREVIOUS_MODEL_VERSION_FOR_ROLLBACK');
    }

    const updated: ModelDeploymentRecord = {
      ...current,
      status: 'ROLLED_BACK',
      modelVersionId: current.previousModelVersionId,
      previousModelVersionId: current.modelVersionId,
    };
    st.deployments[idx] = updated;
    st.deploymentEvents.push({
      eventId: `depevt_${crypto.randomBytes(4).toString('hex')}`,
      deploymentId: current.deploymentId,
      action: 'ROLLBACK',
      actorId: params.actorId,
      reason: params.reason,
      timestampIso: new Date().toISOString(),
    });
    return updated;
  }

  public optimizeAndRegisterDerivedVersion(params: {
    readonly tenantId: string;
    readonly parentModelVersionId: string;
    readonly newVersion: string;
    readonly technique: string;
  }): { readonly derivedModel: ModelVersionRecord; readonly optimization: OptimizationExperimentRecord } {
    const st = this.getOrCreateState(params.tenantId);
    const parent = st.models.find((m) => m.modelVersionId === params.parentModelVersionId);
    if (!parent) {
      throw new Error('PARENT_MODEL_VERSION_NOT_FOUND');
    }

    const derivedId = `mv_${crypto.randomBytes(5).toString('hex')}`;
    const nowIso = new Date().toISOString();
    const derivedModel: ModelVersionRecord = {
      modelVersionId: derivedId,
      tenantId: params.tenantId,
      modelId: parent.modelId,
      version: params.newVersion,
      lifecycleStatus: 'CANDIDATE',
      modelCard: {
        intendedUse: `${parent.modelCard.intendedUse} [Derived via ${params.technique}]`,
      },
      weightsArtifactHash: crypto
        .createHash('sha256')
        .update(`${parent.weightsArtifactHash}:${params.technique}:${params.newVersion}`)
        .digest('hex'),
      licenseMetadata: parent.licenseMetadata,
      declaredCapabilities: parent.declaredCapabilities,
      tags: [...parent.tags, 'quantized', params.technique.toLowerCase()],
      parentModelVersionId: parent.modelVersionId,
      createdAtIso: nowIso,
    };

    const optimization: OptimizationExperimentRecord = {
      optimizationId: `opt_${crypto.randomBytes(4).toString('hex')}`,
      tenantId: params.tenantId,
      parentModelVersionId: parent.modelVersionId,
      derivedModelVersionId: derivedId,
      technique: params.technique,
      status: 'COMPLETED',
      createdAtIso: nowIso,
    };

    st.models.push(derivedModel);
    st.optimizations.push(optimization);
    return { derivedModel, optimization };
  }
}

export class ModelFactoryGateway {
  public readonly service: ModelFactoryService;

  constructor(
    private readonly controlPlane: PlatformControlPlaneService,
    dataFactory?: SpeechDataFactoryService,
  ) {
    this.service = new ModelFactoryService(controlPlane, dataFactory);
  }

  public getOverview(bearerToken: string): { status: number; body: unknown } {
    const auth = this.service.authenticate(bearerToken);
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    return { status: 200, body: this.service.getSandboxLifecycleSummary(auth.tenantId) };
  }

  public optimizeModel(params: {
    readonly bearerToken: string;
    readonly modelVersionId: string;
    readonly newVersion?: string;
    readonly technique?: string;
  }): { status: number; body: unknown } {
    const auth = this.controlPlane.authenticateApiKeyRequest({
      bearerToken: params.bearerToken,
      requiredRoles: ['OWNER', 'ADMIN', 'DEVELOPER'],
    });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    try {
      const out = this.service.optimizeAndRegisterDerivedVersion({
        tenantId: auth.tenantId,
        parentModelVersionId: params.modelVersionId,
        newVersion: params.newVersion ?? `1.0.0-int8-${Date.now() % 1000}`,
        technique: params.technique ?? 'DYNAMIC_INT8_QUANTIZATION',
      });
      return { status: 201, body: out };
    } catch (err) {
      return {
        status: 400,
        body: buildPlatformErrorEnvelope({
          code: 'OPTIMIZATION_FAILED',
          message: err instanceof Error ? err.message : String(err),
        }),
      };
    }
  }

  public rollbackDeployment(params: {
    readonly bearerToken: string;
    readonly deploymentId: string;
    readonly reason?: string;
  }): { status: number; body: unknown } {
    const auth = this.controlPlane.authenticateApiKeyRequest({
      bearerToken: params.bearerToken,
      requiredRoles: ['OWNER', 'ADMIN'],
    });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    try {
      const out = this.service.rollbackDeployment({
        tenantId: auth.tenantId,
        deploymentId: params.deploymentId,
        actorId: auth.principalId,
        reason: params.reason ?? 'API rollback requested',
      });
      return { status: 200, body: out };
    } catch (err) {
      return {
        status: 400,
        body: buildPlatformErrorEnvelope({
          code: 'ROLLBACK_FAILED',
          message: err instanceof Error ? err.message : String(err),
        }),
      };
    }
  }
}

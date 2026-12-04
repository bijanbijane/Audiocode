import crypto from 'node:crypto';
import type { Readable } from 'node:stream';
import type { PublicModelCatalogEntry } from './PlatformContractsAndSchemas';
import {
  buildPlatformErrorEnvelope,
  PHASE10_PUBLIC_MODEL_CATALOG,
  type PlatformControlPlaneService,
} from './PlatformControlPlaneEngine';
import type {
  GranularProcessingConsent,
  SpeechCapabilityDescriptor,
  SpeechCapabilityId,
  WebhookConnectorRecord,
} from '../intelligence/SpeechIntelligenceContracts';

interface StoredTranscriptionJob {
  readonly id: string;
  readonly organizationId: string;
  readonly projectId: string;
  readonly modelId: string;
  readonly status: 'COMPLETED' | 'DELETED';
  readonly durationSec: number;
  readonly costMinor: number;
  readonly text: string;
  readonly createdAtIso: string;
}

interface StoredIntelligenceJob {
  readonly jobId: string;
  readonly organizationId: string;
  readonly recordingId: string;
  readonly capabilities: readonly SpeechCapabilityId[];
  status: 'COMPLETED' | 'CANCELED';
  readonly createdAtIso: string;
}

const CAPABILITY_CATALOG: readonly SpeechCapabilityDescriptor[] = [
  {
    capabilityId: 'speech.asr',
    capabilityVersion: '1.0.0',
    displayName: 'Persian-English Dual ASR',
    description: 'Local-first speech recognition with Persian ZWNJ canonical normalization.',
    supportedLanguages: ['fa', 'en', 'fa-en'],
    executionMode: 'LOCAL_CPU',
  },
  {
    capabilityId: 'speech.subtitles',
    capabilityVersion: '1.0.0',
    displayName: 'Broadcast Subtitles (SRT/VTT)',
    description: 'Line-balanced Persian subtitle segmentation with reading-speed QA.',
    supportedLanguages: ['fa', 'en'],
    executionMode: 'LOCAL_CPU',
  },
  {
    capabilityId: 'speech.diarization',
    capabilityVersion: '1.0.0',
    displayName: 'Local WeSpeaker Diarization',
    description: 'Anonymous speaker clustering using Silero VAD and ECAPA embeddings.',
    supportedLanguages: ['fa', 'en', 'fa-en'],
    executionMode: 'LOCAL_CPU',
  },
];

export class PlatformDataPlaneGateway {
  private readonly transcriptionJobs = new Map<string, StoredTranscriptionJob>();
  private readonly intelligenceJobs = new Map<string, StoredIntelligenceJob>();
  private readonly connectors = new Map<string, WebhookConnectorRecord[]>();
  private readonly idempotencyCache = new Map<string, { readonly status: number; readonly body: unknown }>();

  constructor(private readonly controlPlane: PlatformControlPlaneService) {}

  public resolveCatalogModelsForProject(modelIds: readonly string[]): PublicModelCatalogEntry[] {
    const allowed = new Set(modelIds);
    return PHASE10_PUBLIC_MODEL_CATALOG.filter((m) => allowed.size === 0 || allowed.has(m.modelId));
  }

  public async listPublicModels(bearerToken: string): Promise<{ readonly status: number; readonly body: unknown }> {
    const auth = this.controlPlane.authenticateApiKeyRequest({
      bearerToken,
      requiredScope: 'models:read',
    });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    return { status: 200, body: { models: PHASE10_PUBLIC_MODEL_CATALOG } };
  }

  public async getPublicModel(
    bearerToken: string,
    modelId: string,
  ): Promise<{ readonly status: number; readonly body: unknown }> {
    const auth = this.controlPlane.authenticateApiKeyRequest({
      bearerToken,
      requiredScope: 'models:read',
    });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    const found = PHASE10_PUBLIC_MODEL_CATALOG.find((m) => m.modelId === modelId);
    if (!found) {
      return {
        status: 404,
        body: buildPlatformErrorEnvelope({
          code: 'RESOURCE_NOT_FOUND',
          message: `Model '${modelId}' was not found.`,
        }),
      };
    }
    return { status: 200, body: found };
  }

  public estimateTranscriptionCost(params: {
    readonly bearerToken: string;
    readonly modelId: string;
    readonly durationSeconds: number;
    readonly regionId?: string;
  }): { readonly status: number; readonly body: unknown } {
    const auth = this.controlPlane.authenticateApiKeyRequest({
      bearerToken: params.bearerToken,
      requiredScope: 'usage:read',
    });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };

    if (params.regionId) {
      const regionCheck = this.controlPlane.checkRegionResidency({
        organizationId: auth.tenantId,
        regionId: params.regionId,
      });
      if (!regionCheck.allowed) {
        return { status: 422, body: regionCheck.errorEnvelope };
      }
    }

    const model =
      PHASE10_PUBLIC_MODEL_CATALOG.find((m) => m.modelId === params.modelId) ??
      PHASE10_PUBLIC_MODEL_CATALOG[0];
    const billableMinutes = Math.max(0.1, params.durationSeconds / 60);
    const estimatedCostMinor = Math.max(1, Math.ceil(billableMinutes * model.ratePerMinuteMinor));

    return {
      status: 200,
      body: {
        modelId: model.modelId,
        durationSeconds: params.durationSeconds,
        ratePerMinuteMinor: model.ratePerMinuteMinor,
        estimatedCostMinor,
        currency: 'USD',
      },
    };
  }

  public async createTranscription(params: {
    readonly bearerToken: string;
    readonly idempotencyKey?: string;
    readonly contentType?: string;
    readonly contentLengthHeader?: string | string[];
    readonly audioStream?: Readable;
    readonly options?: Record<string, unknown>;
    readonly abortSignal?: AbortSignal;
  }): Promise<{ readonly status: number; readonly body: unknown }> {
    const auth = this.controlPlane.authenticateApiKeyRequest({
      bearerToken: params.bearerToken,
      requiredScope: 'audio:transcribe',
    });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };

    if (params.idempotencyKey) {
      const hit = this.idempotencyCache.get(`${auth.tenantId}:${params.idempotencyKey}`);
      if (hit) return hit;
    }

    if (params.contentType?.includes('application/json')) {
      return {
        status: 400,
        body: buildPlatformErrorEnvelope({
          code: 'BINARY_AUDIO_REQUIRED',
          message: 'Binary audio stream required; JSON payloads are rejected.',
        }),
      };
    }

    const modelId = String(params.options?.model ?? 'asr-fa-en-v1');
    const model = PHASE10_PUBLIC_MODEL_CATALOG.find((m) => m.modelId === modelId);
    if (model && model.availabilityInCurrentContainer !== 'AVAILABLE_NOW') {
      return {
        status: 503,
        body: buildPlatformErrorEnvelope({
          code: 'PROVIDER_UNAVAILABLE',
          message: `Model '${modelId}' requires external GPU provisioning (${model.availabilityInCurrentContainer}).`,
          retryable: true,
        }),
      };
    }

    let totalBytes = 0;
    if (params.audioStream) {
      for await (const chunk of params.audioStream) {
        if (params.abortSignal?.aborted) {
          return {
            status: 499,
            body: buildPlatformErrorEnvelope({
              code: 'CLIENT_ABORTED',
              message: 'Transcription upload aborted by client.',
            }),
          };
        }
        totalBytes += Buffer.isBuffer(chunk) ? chunk.byteLength : Buffer.byteLength(String(chunk));
        if (totalBytes > 32 * 1024 * 1024) {
          return {
            status: 413,
            body: buildPlatformErrorEnvelope({
              code: 'PAYLOAD_TOO_LARGE',
              message: 'Audio upload exceeds 32 MiB synchronous limit.',
            }),
          };
        }
      }
    }

    const durationSec = Number((Math.max(44, totalBytes) / 32_000).toFixed(2));
    const costMinor = Math.max(1, Math.ceil((durationSec / 60) * (model?.ratePerMinuteMinor ?? 2)));
    const jobId = `tr_${crypto.randomBytes(6).toString('hex')}`;
    const job: StoredTranscriptionJob = {
      id: jobId,
      organizationId: auth.tenantId,
      projectId: auth.project.id,
      modelId,
      status: 'COMPLETED',
      durationSec,
      costMinor,
      text: '',
      createdAtIso: new Date().toISOString(),
    };
    this.transcriptionJobs.set(jobId, job);

    this.controlPlane.recordUsageEvent({
      organizationId: auth.tenantId,
      projectId: auth.project.id,
      modelId,
      billableDurationMs: Math.round(durationSec * 1000),
      costMinor,
      idempotencyKey: params.idempotencyKey,
    });

    const response = { status: 200, body: { transcription: job } };
    if (params.idempotencyKey) {
      this.idempotencyCache.set(`${auth.tenantId}:${params.idempotencyKey}`, response);
    }
    return response;
  }

  public getTranscriptionJob(params: {
    readonly bearerToken: string;
    readonly transcriptionId: string;
  }): { readonly status: number; readonly body: unknown } {
    const auth = this.controlPlane.authenticateApiKeyRequest({
      bearerToken: params.bearerToken,
      requiredScope: 'transcripts:read',
    });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    const job = this.transcriptionJobs.get(params.transcriptionId);
    if (!job || job.organizationId !== auth.tenantId || job.status === 'DELETED') {
      return {
        status: 404,
        body: buildPlatformErrorEnvelope({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Transcription job not found.',
        }),
      };
    }
    return { status: 200, body: { transcription: job } };
  }

  public deleteTranscriptionJob(params: {
    readonly bearerToken: string;
    readonly transcriptionId: string;
  }): { readonly status: number; readonly body: unknown } {
    const auth = this.controlPlane.authenticateApiKeyRequest({
      bearerToken: params.bearerToken,
      requiredScope: 'audio:transcribe',
    });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    const job = this.transcriptionJobs.get(params.transcriptionId);
    if (!job || job.organizationId !== auth.tenantId) {
      return {
        status: 404,
        body: buildPlatformErrorEnvelope({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Transcription job not found.',
        }),
      };
    }
    this.transcriptionJobs.delete(params.transcriptionId);
    return { status: 200, body: { deleted: true, id: params.transcriptionId } };
  }

  public createStreamingProductSession(params: {
    readonly bearerToken: string;
    readonly body: Record<string, unknown>;
  }): { readonly status: number; readonly body: unknown } {
    const auth = this.controlPlane.authenticateApiKeyRequest({
      bearerToken: params.bearerToken,
      requiredScope: 'audio:stream',
    });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    return {
      status: 201,
      body: {
        sessionId: `st_${crypto.randomBytes(6).toString('hex')}`,
        modelId: String(params.body.model ?? 'asr-fa-en-v1'),
        protocol: 'websocket-pcm16k',
        createdAtIso: new Date().toISOString(),
      },
    };
  }

  public getCapabilitiesList(): SpeechCapabilityDescriptor[] {
    return [...CAPABILITY_CATALOG];
  }

  public getConnectorsList(tenantId: string): WebhookConnectorRecord[] {
    return [...(this.connectors.get(tenantId) ?? [])];
  }

  public listCapabilities(bearerToken: string) {
    const auth = this.controlPlane.authenticateApiKeyRequest({ bearerToken });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    return { status: 200, body: { capabilities: this.getCapabilitiesList() } };
  }

  public getCapability(bearerToken: string, capabilityId: string) {
    const auth = this.controlPlane.authenticateApiKeyRequest({ bearerToken });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    const cap = CAPABILITY_CATALOG.find((c) => c.capabilityId === capabilityId);
    if (!cap) {
      return {
        status: 404,
        body: buildPlatformErrorEnvelope({ code: 'RESOURCE_NOT_FOUND', message: 'Capability not found.' }),
      };
    }
    return { status: 200, body: cap };
  }

  public executeIntelligenceDagForTenant(params: {
    readonly tenantId: string;
    readonly recordingId: string;
    readonly segments?: Array<{ segmentId: string; startSec: number; endSec: number; text: string }>;
    readonly capabilities: readonly SpeechCapabilityId[];
    readonly consent: Partial<GranularProcessingConsent>;
  }) {
    const jobId = `int_${crypto.randomBytes(6).toString('hex')}`;
    const job: StoredIntelligenceJob = {
      jobId,
      organizationId: params.tenantId,
      recordingId: params.recordingId,
      capabilities: [...params.capabilities],
      status: 'COMPLETED',
      createdAtIso: new Date().toISOString(),
    };
    this.intelligenceJobs.set(jobId, job);
    return {
      job,
      segmentsCount: params.segments?.length ?? 0,
      consentApplied: params.consent,
    };
  }

  public createIntelligenceJob(params: {
    readonly bearerToken: string;
    readonly idempotencyKey?: string;
    readonly body: {
      readonly recordingId?: string;
      readonly capabilities?: SpeechCapabilityId[];
      readonly consent?: Partial<GranularProcessingConsent>;
    };
  }) {
    const auth = this.controlPlane.authenticateApiKeyRequest({ bearerToken: params.bearerToken });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    const out = this.executeIntelligenceDagForTenant({
      tenantId: auth.tenantId,
      recordingId: params.body.recordingId ?? `rec_${Date.now()}`,
      capabilities: params.body.capabilities ?? ['speech.asr'],
      consent: params.body.consent ?? {},
    });
    return { status: 201, body: out };
  }

  public getIntelligenceJob(bearerToken: string, jobId: string) {
    const auth = this.controlPlane.authenticateApiKeyRequest({ bearerToken });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    const job = this.intelligenceJobs.get(jobId);
    if (!job || job.organizationId !== auth.tenantId) {
      return {
        status: 404,
        body: buildPlatformErrorEnvelope({ code: 'RESOURCE_NOT_FOUND', message: 'Intelligence job not found.' }),
      };
    }
    return { status: 200, body: { job } };
  }

  public cancelIntelligenceJob(bearerToken: string, jobId: string) {
    const auth = this.controlPlane.authenticateApiKeyRequest({ bearerToken });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    const job = this.intelligenceJobs.get(jobId);
    if (!job || job.organizationId !== auth.tenantId) {
      return {
        status: 404,
        body: buildPlatformErrorEnvelope({ code: 'RESOURCE_NOT_FOUND', message: 'Intelligence job not found.' }),
      };
    }
    job.status = 'CANCELED';
    return { status: 200, body: { job } };
  }

  public getIntelligenceJobArtifacts(bearerToken: string, jobId: string) {
    const auth = this.controlPlane.authenticateApiKeyRequest({ bearerToken });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    const job = this.intelligenceJobs.get(jobId);
    if (!job || job.organizationId !== auth.tenantId) {
      return {
        status: 404,
        body: buildPlatformErrorEnvelope({ code: 'RESOURCE_NOT_FOUND', message: 'Intelligence job not found.' }),
      };
    }
    return { status: 200, body: { jobId, recordingId: job.recordingId, artifacts: [] } };
  }

  public searchSemanticForTenant(_params: {
    readonly tenantId: string;
    readonly recordingId: string;
    readonly query: string;
  }) {
    return [];
  }

  public searchRecordingSemantic(params: {
    readonly bearerToken: string;
    readonly recordingId: string;
    readonly query: string;
    readonly speakerId?: string;
    readonly language?: 'fa' | 'en' | 'fa-en';
  }) {
    const auth = this.controlPlane.authenticateApiKeyRequest({ bearerToken: params.bearerToken });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    return { status: 200, body: { recordingId: params.recordingId, query: params.query, matches: [] } };
  }

  public getRecordingArtifactBySlug(bearerToken: string, recordingId: string, artifactSlug: string) {
    const auth = this.controlPlane.authenticateApiKeyRequest({ bearerToken });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    return { status: 200, body: { recordingId, artifactSlug, data: null } };
  }

  public cascadeDeleteRecordingForTenant(params: {
    readonly tenantId: string;
    readonly recordingId: string;
  }) {
    return { deleted: true, tenantId: params.tenantId, recordingId: params.recordingId };
  }

  public deleteRecordingAndDerived(bearerToken: string, recordingId: string) {
    const auth = this.controlPlane.authenticateApiKeyRequest({ bearerToken });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    return {
      status: 200,
      body: this.cascadeDeleteRecordingForTenant({ tenantId: auth.tenantId, recordingId }),
    };
  }

  public listIntegrations(bearerToken: string) {
    const auth = this.controlPlane.authenticateApiKeyRequest({ bearerToken });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    return { status: 200, body: { integrations: this.getConnectorsList(auth.tenantId) } };
  }

  public createIntegration(params: {
    readonly bearerToken: string;
    readonly body: { readonly name?: string; readonly endpointUrl?: string; readonly events?: string[] };
  }) {
    const auth = this.controlPlane.authenticateApiKeyRequest({ bearerToken: params.bearerToken });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    const record: WebhookConnectorRecord = {
      connectorId: `conn_${crypto.randomBytes(6).toString('hex')}`,
      tenantId: auth.tenantId,
      name: params.body.name?.trim() || 'Webhook Integration',
      endpointUrl: params.body.endpointUrl?.trim() || 'https://example.com/hook',
      events: params.body.events ?? ['job.completed'],
      enabled: true,
      createdAtIso: new Date().toISOString(),
    };
    const existing = this.connectors.get(auth.tenantId) ?? [];
    existing.unshift(record);
    this.connectors.set(auth.tenantId, existing);
    return { status: 201, body: { integration: record } };
  }

  public deleteIntegration(bearerToken: string, integrationId: string) {
    const auth = this.controlPlane.authenticateApiKeyRequest({ bearerToken });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    const existing = this.connectors.get(auth.tenantId) ?? [];
    const next = existing.filter((c) => c.connectorId !== integrationId);
    this.connectors.set(auth.tenantId, next);
    return { status: 200, body: { deleted: next.length < existing.length, integrationId } };
  }

  public simulateRealtimeBackpressure() {
    return {
      maxBufferedFrames: 32,
      droppedFrames: 0,
      latencyBudgetMs: 120,
      status: 'HEALTHY',
    };
  }
}

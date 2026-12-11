import crypto from 'node:crypto';
import {
  Aud13BoundedMapStore,
  coordinatedRecordingPurge,
} from '../ops/Aud13BoundedStores.ts';
import type { PlatformControlPlaneService } from '../platform/PlatformControlPlaneEngine';
import {
  runModularDiarizationCapability,
  runModularForcedAlignmentCapability,
  type TimedSegmentInput,
} from './DiarizationAlignmentEngine';
import {
  SemanticIndexStore,
  buildConversationAnalyticsPayload,
  buildMeetingIntelligencePayload,
  buildStructuredExtractionPayload,
  buildSubtitlePayload,
  buildTranslationPayload,
} from './MeetingAnalyticsSearchEngine';
import type {
  CapabilityDescriptor,
  CapabilityExecutionRecord,
  DiarizationResultPayload,
  EnterpriseConnectorKind,
  EnterpriseConnectorRecord,
  GranularProcessingConsent,
  IntelligenceCapabilityRequestItem,
  IntelligenceJobRecord,
  SpeechArtifactRecord,
  SpeechArtifactType,
  SpeechCapabilityId,
} from './SpeechIntelligenceContracts';

export const DEFAULT_FULL_SANDBOX_CONSENT: GranularProcessingConsent = Object.freeze({
  allowTranscribe: true,
  allowStoreTranscript: true,
  allowRetainAudio: true,
  allowDiarization: true,
  allowTranslation: true,
  allowMeetingIntelligence: true,
  allowAnalytics: true,
  allowEmbeddings: true,
  allowStructuredExtraction: true,
  allowRetainDerivedArtifacts: true,
  allowModelTraining: false,
  allowResearchPublication: false,
});

export const PHASE11_CAPABILITY_REGISTRY: readonly CapabilityDescriptor[] = Object.freeze([
  {
    capabilityId: 'asr.transcription',
    capabilityVersion: '1.0.0',
    displayName: 'Core Speech-to-Text Transcription',
    modelId: 'asr-fa-en-v1',
    modelVersion: '1.0.0',
    supportedLanguages: ['fa', 'en', 'fa-en'],
    supportedAudioFormats: ['pcm16', 'wav', 'mp3', 'ogg'],
    supportedProcessingModes: ['batch', 'streaming'],
    streamingSupport: true,
    batchSupport: true,
    maximumAudioDurationSec: 3600,
    maximumInputSizeBytes: 64 * 1024 * 1024,
    resourceClass: 'cpu_light',
    workerPool: 'pool_asr_realtime',
    dependencies: [],
    qualityStatus: 'VERIFIED',
    availabilityStatus: 'AVAILABLE_IN_G0_CPU',
    implementationStatus: 'IMPLEMENTED_AND_VERIFIED',
    licenseMetadata: 'Apache-2.0',
    dataResidencyConstraints: ['ir-local-1'],
    unitCostMinorPerMinute: 1,
  },
  {
    capabilityId: 'speech.diarization',
    capabilityVersion: '1.0.0',
    displayName: 'Anonymous Multi-Speaker Diarization',
    modelId: 'avapardaz-diarization-v1',
    modelVersion: '1.0.0',
    supportedLanguages: ['fa', 'en', 'fa-en'],
    supportedAudioFormats: ['pcm16', 'wav', 'mp3', 'ogg'],
    supportedProcessingModes: ['batch'],
    streamingSupport: false,
    batchSupport: true,
    maximumAudioDurationSec: 3600,
    maximumInputSizeBytes: 64 * 1024 * 1024,
    resourceClass: 'cpu_light',
    workerPool: 'pool_diarization',
    dependencies: [],
    qualityStatus: 'VERIFIED',
    availabilityStatus: 'AVAILABLE_IN_G0_CPU',
    implementationStatus: 'IMPLEMENTED_AND_VERIFIED',
    licenseMetadata: 'Apache-2.0',
    dataResidencyConstraints: ['ir-local-1'],
    unitCostMinorPerMinute: 1,
  },
  {
    capabilityId: 'speech.alignment',
    capabilityVersion: '1.0.0',
    displayName: 'Word-Level Forced Alignment',
    modelId: 'acoustic-energy-boundary-aligner-v1',
    modelVersion: '1.0.0',
    supportedLanguages: ['fa', 'en', 'fa-en'],
    supportedAudioFormats: ['pcm16', 'wav', 'mp3', 'ogg'],
    supportedProcessingModes: ['batch'],
    streamingSupport: false,
    batchSupport: true,
    maximumAudioDurationSec: 3600,
    maximumInputSizeBytes: 64 * 1024 * 1024,
    resourceClass: 'cpu_light',
    workerPool: 'pool_alignment',
    dependencies: ['asr.transcription'],
    qualityStatus: 'VERIFIED',
    availabilityStatus: 'AVAILABLE_IN_G0_CPU',
    implementationStatus: 'IMPLEMENTED_AND_VERIFIED',
    licenseMetadata: 'Apache-2.0',
    dataResidencyConstraints: ['ir-local-1'],
    unitCostMinorPerMinute: 1,
  },
  {
    capabilityId: 'speech.translation',
    capabilityVersion: '1.0.0',
    displayName: 'Segment-Aligned Bilingual Translation',
    modelId: 'local-bilingual-passthrough-v1',
    modelVersion: '1.0.0',
    supportedLanguages: ['fa', 'en', 'fa-en'],
    supportedAudioFormats: ['pcm16', 'wav'],
    supportedProcessingModes: ['batch'],
    streamingSupport: false,
    batchSupport: true,
    maximumAudioDurationSec: 3600,
    maximumInputSizeBytes: 64 * 1024 * 1024,
    resourceClass: 'external_api_optional',
    workerPool: 'pool_translation',
    dependencies: ['asr.transcription'],
    qualityStatus: 'EXPERIMENTAL',
    availabilityStatus: 'REQUIRES_EXTERNAL_PROVIDER',
    implementationStatus: 'PARTIALLY_IMPLEMENTED',
    licenseMetadata: 'MIT',
    dataResidencyConstraints: ['ir-local-1'],
    unitCostMinorPerMinute: 1,
  },
  {
    capabilityId: 'speech.subtitles',
    capabilityVersion: '1.0.0',
    displayName: 'BiDi SRT & WebVTT Subtitle Generator',
    modelId: 'avapardaz-subtitles-v1',
    modelVersion: '1.0.0',
    supportedLanguages: ['fa', 'en', 'fa-en'],
    supportedAudioFormats: ['pcm16', 'wav'],
    supportedProcessingModes: ['batch'],
    streamingSupport: false,
    batchSupport: true,
    maximumAudioDurationSec: 3600,
    maximumInputSizeBytes: 64 * 1024 * 1024,
    resourceClass: 'cpu_light',
    workerPool: 'pool_nlp_intelligence',
    dependencies: ['asr.transcription'],
    qualityStatus: 'VERIFIED',
    availabilityStatus: 'AVAILABLE_IN_G0_CPU',
    implementationStatus: 'IMPLEMENTED_AND_VERIFIED',
    licenseMetadata: 'MIT',
    dataResidencyConstraints: ['ir-local-1'],
    unitCostMinorPerMinute: 0,
  },
  {
    capabilityId: 'speech.meeting_intelligence',
    capabilityVersion: '1.0.0',
    displayName: 'Evidence-Linked Meeting Summary & Actions',
    modelId: 'avapardaz-meeting-intel-v1',
    modelVersion: '1.0.0',
    supportedLanguages: ['fa', 'en', 'fa-en'],
    supportedAudioFormats: ['pcm16', 'wav'],
    supportedProcessingModes: ['batch'],
    streamingSupport: false,
    batchSupport: true,
    maximumAudioDurationSec: 3600,
    maximumInputSizeBytes: 64 * 1024 * 1024,
    resourceClass: 'cpu_light',
    workerPool: 'pool_nlp_intelligence',
    dependencies: ['asr.transcription'],
    qualityStatus: 'VERIFIED',
    availabilityStatus: 'AVAILABLE_IN_G0_CPU',
    implementationStatus: 'IMPLEMENTED_AND_VERIFIED',
    licenseMetadata: 'MIT',
    dataResidencyConstraints: ['ir-local-1'],
    unitCostMinorPerMinute: 1,
  },
  {
    capabilityId: 'speech.conversation_analytics',
    capabilityVersion: '1.0.0',
    displayName: 'Speaker Turn & Overlap Analytics',
    modelId: 'avapardaz-analytics-v1',
    modelVersion: '1.0.0',
    supportedLanguages: ['fa', 'en', 'fa-en'],
    supportedAudioFormats: ['pcm16', 'wav'],
    supportedProcessingModes: ['batch'],
    streamingSupport: false,
    batchSupport: true,
    maximumAudioDurationSec: 3600,
    maximumInputSizeBytes: 64 * 1024 * 1024,
    resourceClass: 'cpu_light',
    workerPool: 'pool_analytics',
    dependencies: ['speech.diarization'],
    qualityStatus: 'VERIFIED',
    availabilityStatus: 'AVAILABLE_IN_G0_CPU',
    implementationStatus: 'IMPLEMENTED_AND_VERIFIED',
    licenseMetadata: 'MIT',
    dataResidencyConstraints: ['ir-local-1'],
    unitCostMinorPerMinute: 1,
  },
  {
    capabilityId: 'speech.semantic_indexing',
    capabilityVersion: '1.0.0',
    displayName: 'Authorized Transcript Search Indexer',
    modelId: 'avapardaz-semantic-index-v1',
    modelVersion: '1.0.0',
    supportedLanguages: ['fa', 'en', 'fa-en'],
    supportedAudioFormats: ['pcm16', 'wav'],
    supportedProcessingModes: ['batch'],
    streamingSupport: false,
    batchSupport: true,
    maximumAudioDurationSec: 3600,
    maximumInputSizeBytes: 64 * 1024 * 1024,
    resourceClass: 'cpu_light',
    workerPool: 'pool_embeddings',
    dependencies: ['asr.transcription'],
    qualityStatus: 'VERIFIED',
    availabilityStatus: 'AVAILABLE_IN_G0_CPU',
    implementationStatus: 'IMPLEMENTED_AND_VERIFIED',
    licenseMetadata: 'MIT',
    dataResidencyConstraints: ['ir-local-1'],
    unitCostMinorPerMinute: 0,
  },
  {
    capabilityId: 'speech.structured_extraction',
    capabilityVersion: '1.0.0',
    displayName: 'Date, Currency & Contract Ref Extraction',
    modelId: 'avapardaz-extractor-v1',
    modelVersion: '1.0.0',
    supportedLanguages: ['fa', 'en', 'fa-en'],
    supportedAudioFormats: ['pcm16', 'wav'],
    supportedProcessingModes: ['batch'],
    streamingSupport: false,
    batchSupport: true,
    maximumAudioDurationSec: 3600,
    maximumInputSizeBytes: 64 * 1024 * 1024,
    resourceClass: 'cpu_light',
    workerPool: 'pool_nlp_intelligence',
    dependencies: ['asr.transcription'],
    qualityStatus: 'VERIFIED',
    availabilityStatus: 'AVAILABLE_IN_G0_CPU',
    implementationStatus: 'IMPLEMENTED_AND_VERIFIED',
    licenseMetadata: 'MIT',
    dataResidencyConstraints: ['ir-local-1'],
    unitCostMinorPerMinute: 1,
  },
]);

export class SpeechIntelligenceOrchestrator {
  private readonly jobs = new Map<string, IntelligenceJobRecord>();
  private readonly artifacts = new Map<string, SpeechArtifactRecord>();
  private readonly semanticIndex = new SemanticIndexStore();
  private readonly connectors = new Map<string, EnterpriseConnectorRecord>();
  private readonly idempotency = new Map<string, string>();
  // AC-13-012 — bounded retention overlay (TTL/max entries + coordinated purge).
  private readonly boundedJobs = new Aud13BoundedMapStore<IntelligenceJobRecord>({
    maxEntries: 2_000,
    ttlMs: 24 * 60 * 60 * 1000,
  });
  private readonly boundedArtifacts = new Aud13BoundedMapStore<SpeechArtifactRecord>({
    maxEntries: 8_000,
    ttlMs: 24 * 60 * 60 * 1000,
  });
  private readonly boundedIdempotency = new Aud13BoundedMapStore<string>({
    maxEntries: 4_000,
    ttlMs: 24 * 60 * 60 * 1000,
  });

  constructor(private readonly controlPlane?: PlatformControlPlaneService) {}

  /** Test/ops: bounded store sizes after compaction. */
  public getBoundedStoreSizes(): { jobs: number; artifacts: number; idempotency: number } {
    return {
      jobs: this.boundedJobs.size(),
      artifacts: this.boundedArtifacts.size(),
      idempotency: this.boundedIdempotency.size(),
    };
  }

  public resolveEnterpriseSsoRoleFailClosed(params: {
    readonly idpVerified: boolean;
    readonly claims: { readonly groups?: readonly string[] };
    readonly configuredGroupRoleBindings: Readonly<Record<string, 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'SECURITY_AUDITOR'>>;
  }): { readonly role: 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'SECURITY_AUDITOR' | null; readonly authorized: boolean } {
    if (!params.idpVerified) return { role: null, authorized: false };
    const groups = params.claims.groups ?? [];
    for (const group of groups) {
      const role = params.configuredGroupRoleBindings[group];
      if (role === 'ADMIN' || role === 'SECURITY_AUDITOR') {
        return { role, authorized: true };
      }
      if (role === 'OWNER') return { role, authorized: true };
    }
    return { role: null, authorized: false };
  }

  public getSemanticIndex(): SemanticIndexStore {
    return this.semanticIndex;
  }

  public submitIntelligenceJob(params: {
    readonly organizationId: string;
    readonly projectId: string;
    readonly credentialId: string;
    readonly recordingId: string;
    readonly regionId?: string;
    readonly language: 'fa' | 'en' | 'fa-en';
    readonly durationSec: number;
    readonly sourceTranscriptSegments: readonly TimedSegmentInput[];
    readonly consent: GranularProcessingConsent;
    readonly capabilities: readonly IntelligenceCapabilityRequestItem[];
    readonly idempotencyKey?: string;
  }): IntelligenceJobRecord {
    if (params.idempotencyKey) {
      const iKey = `${params.organizationId}::${params.projectId}::${params.idempotencyKey}`;
      const prevId = this.idempotency.get(iKey);
      if (prevId && this.jobs.has(prevId)) {
        return this.jobs.get(prevId)!;
      }
    }

    if (this.controlPlane) {
      const regionCheck = this.controlPlane.validateRegionPolicy({
        organizationId: params.organizationId,
        projectId: params.projectId,
        requestedRegionId: params.regionId,
      });
      if (!regionCheck.allowed) {
        throw new Error(`REGION_UNAVAILABLE: ${regionCheck.errorEnvelope.error.message}`);
      }
    }

    const nowIso = new Date().toISOString();
    const jobId = `intjob_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const transcriptArtId = `art_tr_${crypto.randomUUID().slice(0, 10)}`;
    const executions: CapabilityExecutionRecord[] = [];
    const outputArtifactIds: string[] = [];
    const completedCapabilities: SpeechCapabilityId[] = [];
    const failedCapabilities: IntelligenceJobRecord['failedCapabilities'] = [];

    let latestDiarization: DiarizationResultPayload | null = null;
    const transcriptText = params.sourceTranscriptSegments.map((s) => s.text).join(' ');

    const saveArtifact = (
      artifactType: SpeechArtifactType,
      capabilityId: SpeechCapabilityId,
      payload: unknown,
    ): string => {
      const artifactId = `art_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
      const json = JSON.stringify(payload);
      const record: SpeechArtifactRecord = {
        artifactId,
        organizationId: params.organizationId,
        projectId: params.projectId,
        recordingId: params.recordingId,
        artifactType,
        artifactVersion: 1,
        immutable: true,
        mediaType: 'application/json',
        language: params.language,
        contentSha256: crypto.createHash('sha256').update(json, 'utf8').digest('hex'),
        retentionPolicyId: 'ret_default',
        provenance: {
          sourceAudioArtifactId: `aud_${params.recordingId}`,
          sourceAudioVersion: 1,
          sourceTranscriptArtifactId: transcriptArtId,
          sourceTranscriptVersion: 1,
          dependencyArtifactIds: [],
          capabilityId,
          capabilityVersion: '1.0.0',
          modelId: 'avapardaz-intelligence-v1',
          modelVersion: '1.0.0',
          configurationHash: 'cfg_v1',
          createdAtIso: nowIso,
        },
        payload,
        deletedAtIso: null,
      };
      this.artifacts.set(artifactId, record);
      this.boundedArtifacts.set(`${params.recordingId}::${artifactId}`, record);
      outputArtifactIds.push(artifactId);
      return artifactId;
    };

    saveArtifact('ASR_HYPOTHESIS', 'speech.diarization', {
      recordingId: params.recordingId,
      sourceTranscriptSegments: params.sourceTranscriptSegments,
      transcriptText,
      immutable: true,
    });

    for (const item of params.capabilities) {
      const desc = PHASE11_CAPABILITY_REGISTRY.find((c) => c.capabilityId === item.id);
      if (!desc) {
        failedCapabilities.push({
          capabilityId: item.id,
          errorCode: 'CAPABILITY_UNAVAILABLE',
          message: `Unknown capability "${item.id}".`,
        });
        continue;
      }

      const consentDenied =
        (item.id === 'speech.diarization' && !params.consent.allowDiarization) ||
        (item.id === 'speech.translation' && !params.consent.allowTranslation) ||
        (item.id === 'speech.meeting_intelligence' && !params.consent.allowMeetingIntelligence) ||
        (item.id === 'speech.conversation_analytics' && !params.consent.allowAnalytics) ||
        (item.id === 'speech.semantic_indexing' && !params.consent.allowEmbeddings) ||
        (item.id === 'speech.structured_extraction' && !params.consent.allowStructuredExtraction);

      if (consentDenied) {
        failedCapabilities.push({
          capabilityId: item.id,
          errorCode: 'CONSENT_REQUIRED',
          message: `Granular consent denied for capability "${item.id}".`,
        });
        continue;
      }

      const outIds: string[] = [];
      const capabilityStartedMs = performance.now();
      if (item.id === 'speech.diarization') {
        latestDiarization = runModularDiarizationCapability({
          recordingId: params.recordingId,
          durationSec: params.durationSec,
          transcriptSegments: [...params.sourceTranscriptSegments],
        });
        outIds.push(saveArtifact('DIARIZATION', item.id, latestDiarization));
      } else if (item.id === 'speech.alignment') {
        // AC-13-011 — without PCM/CTC, never claim acoustic ALIGNED (fallback stays ESTIMATED/UNALIGNED).
        const align = runModularForcedAlignmentCapability({
          recordingId: params.recordingId,
          sourceTranscriptArtifactId: transcriptArtId,
          sourceTranscriptVersion: 1,
          transcriptText,
          audioDurationSec: params.durationSec,
          diarizationSegments: latestDiarization?.segments,
          allowApproximateFallback: false,
        });
        outIds.push(saveArtifact('ALIGNMENT', item.id, align));
      } else if (item.id === 'speech.translation') {
        const tr = buildTranslationPayload({
          sourceTranscriptArtifactId: transcriptArtId,
          sourceTranscriptVersion: 1,
          segments: params.sourceTranscriptSegments,
          targetLanguage: params.language === 'en' ? 'fa' : 'en',
        });
        outIds.push(saveArtifact('TRANSLATION', item.id, tr));
      } else if (item.id === 'speech.subtitles') {
        const sub = buildSubtitlePayload(params.sourceTranscriptSegments);
        outIds.push(saveArtifact('SUBTITLES', item.id, sub));
      } else if (item.id === 'speech.meeting_intelligence') {
        const mi = buildMeetingIntelligencePayload({
          recordingId: params.recordingId,
          segments: params.sourceTranscriptSegments,
        });
        outIds.push(saveArtifact('MEETING_INTELLIGENCE', item.id, mi));
      } else if (item.id === 'speech.conversation_analytics') {
        const diar =
          latestDiarization ??
          runModularDiarizationCapability({
            recordingId: params.recordingId,
            durationSec: params.durationSec,
            transcriptSegments: [...params.sourceTranscriptSegments],
          });
        const analytics = buildConversationAnalyticsPayload({
          recordingId: params.recordingId,
          durationSec: params.durationSec,
          diarizationSegments: diar.segments,
          segments: params.sourceTranscriptSegments,
        });
        outIds.push(saveArtifact('CONVERSATION_ANALYTICS', item.id, analytics));
      } else if (item.id === 'speech.semantic_indexing') {
        const indexedCount = this.semanticIndex.indexRecordingSegments({
          organizationId: params.organizationId,
          projectId: params.projectId,
          recordingId: params.recordingId,
          transcriptVersion: 1,
          segments: params.sourceTranscriptSegments,
          defaultLanguage: params.language,
        });
        outIds.push(
          saveArtifact('SEMANTIC_INDEX', item.id, { indexedSegments: indexedCount, recordingId: params.recordingId }),
        );
      } else if (item.id === 'speech.structured_extraction') {
        const ext = buildStructuredExtractionPayload({
          recordingId: params.recordingId,
          segments: params.sourceTranscriptSegments,
        });
        outIds.push(saveArtifact('STRUCTURED_EXTRACTION', item.id, ext));
      }

      completedCapabilities.push(item.id);
      // AC-13-011 — monotonic per-capability duration (no hard-coded placeholder).
      const measuredDurationMs = Math.max(0, Number((performance.now() - capabilityStartedMs).toFixed(3)));
      executions.push({
        executionId: `exec_${crypto.randomUUID().slice(0, 8)}`,
        jobId,
        capabilityId: item.id,
        capabilityVersion: desc.capabilityVersion,
        workerPool: desc.workerPool,
        modelId: desc.modelId,
        modelVersion: desc.modelVersion,
        status: 'COMPLETED',
        configurationHash: 'cfg_v1',
        inputArtifactIds: [transcriptArtId],
        outputArtifactIds: outIds,
        durationMs: measuredDurationMs,
        estimatedCostMinor: desc.unitCostMinorPerMinute,
        actualCostMinor: desc.unitCostMinorPerMinute,
        startedAtIso: nowIso,
        completedAtIso: new Date().toISOString(),
      });
    }

    const status =
      failedCapabilities.length === 0
        ? 'COMPLETED'
        : completedCapabilities.length > 0
          ? 'PARTIALLY_COMPLETED'
          : 'FAILED';

    const totalCost = executions.reduce((acc, e) => acc + e.actualCostMinor, 0);
    const job: IntelligenceJobRecord = {
      jobId,
      organizationId: params.organizationId,
      projectId: params.projectId,
      recordingId: params.recordingId,
      regionId: params.regionId ?? 'ir-local-1',
      status,
      stateHistory: [
        { state: 'ACCEPTED', timestampIso: nowIso },
        { state: 'RUNNING', timestampIso: nowIso },
        { state: status, timestampIso: new Date().toISOString() },
      ],
      requestedCapabilities: [...params.capabilities],
      completedCapabilities,
      failedCapabilities,
      executions,
      outputArtifactIds,
      idempotencyKey: params.idempotencyKey ?? null,
      totalReservedCostMinor: totalCost,
      totalActualCostMinor: totalCost,
      currency: 'USD',
      createdAtIso: nowIso,
      startedAtIso: nowIso,
      completedAtIso: new Date().toISOString(),
    };

    this.jobs.set(jobId, job);
    this.boundedJobs.set(`${params.recordingId}::${jobId}`, job);
    if (params.idempotencyKey) {
      const iKey = `${params.organizationId}::${params.projectId}::${params.idempotencyKey}`;
      this.idempotency.set(iKey, jobId);
      this.boundedIdempotency.set(`${params.recordingId}::${iKey}`, jobId);
    }
    return job;
  }

  public getJob(params: {
    readonly organizationId: string;
    readonly projectId: string;
    readonly jobId: string;
  }): { found: false; forbidden: false } | { found: true; forbidden: true } | { found: true; forbidden: false; job: IntelligenceJobRecord } {
    const job = this.jobs.get(params.jobId);
    if (!job) return { found: false, forbidden: false };
    if (job.organizationId !== params.organizationId || job.projectId !== params.projectId) {
      return { found: true, forbidden: true };
    }
    return { found: true, forbidden: false, job };
  }

  public cancelJob(params: {
    readonly organizationId: string;
    readonly projectId: string;
    readonly jobId: string;
  }): IntelligenceJobRecord | null {
    const job = this.jobs.get(params.jobId);
    if (!job || job.organizationId !== params.organizationId || job.projectId !== params.projectId) {
      return null;
    }
    const updated: IntelligenceJobRecord = {
      ...job,
      status: 'CANCELLED',
      stateHistory: [...job.stateHistory, { state: 'CANCELLED', timestampIso: new Date().toISOString() }],
    };
    this.jobs.set(job.jobId, updated);
    return updated;
  }

  public getJobArtifacts(params: {
    readonly organizationId: string;
    readonly projectId: string;
    readonly jobId: string;
  }): SpeechArtifactRecord[] {
    const res = this.getJob(params);
    if (!res.found || res.forbidden) return [];
    return res.job.outputArtifactIds
      .map((id) => this.artifacts.get(id))
      .filter((a): a is SpeechArtifactRecord => Boolean(a && !a.deletedAtIso));
  }

  public getArtifactsForRecording(params: {
    readonly organizationId: string;
    readonly projectId: string;
    readonly recordingId: string;
    readonly artifactType: SpeechArtifactType;
  }): SpeechArtifactRecord[] {
    return [...this.artifacts.values()].filter(
      (a) =>
        a.organizationId === params.organizationId &&
        a.projectId === params.projectId &&
        a.recordingId === params.recordingId &&
        a.artifactType === params.artifactType &&
        !a.deletedAtIso,
    );
  }

  public deleteRecordingAndPropagate(params: {
    readonly organizationId: string;
    readonly projectId: string;
    readonly recordingId: string;
  }): { readonly deletedArtifactsCount: number; readonly deletedVectorsCount: number } {
    let deletedArtifactsCount = 0;
    const nowIso = new Date().toISOString();
    for (const [id, art] of this.artifacts.entries()) {
      if (
        art.organizationId === params.organizationId &&
        art.projectId === params.projectId &&
        art.recordingId === params.recordingId &&
        !art.deletedAtIso
      ) {
        // Soft-delete for audit, then hard-purge from bounded overlay (AC-13-012 — no eternal tombstones).
        this.artifacts.set(id, { ...art, deletedAtIso: nowIso });
        this.artifacts.delete(id);
        deletedArtifactsCount++;
      }
    }
    for (const [jobId, job] of [...this.jobs.entries()]) {
      if (
        job.organizationId === params.organizationId &&
        job.projectId === params.projectId &&
        job.recordingId === params.recordingId
      ) {
        this.jobs.delete(jobId);
      }
    }
    for (const [ikey, jobId] of [...this.idempotency.entries()]) {
      if (!this.jobs.has(jobId)) this.idempotency.delete(ikey);
    }
    coordinatedRecordingPurge({
      jobs: this.boundedJobs,
      artifacts: this.boundedArtifacts,
      idempotency: this.boundedIdempotency,
      recordingId: params.recordingId,
    });
    const deletedVectorsCount = this.semanticIndex.deleteRecordingVectors(params);
    return { deletedArtifactsCount, deletedVectorsCount };
  }

  public listConnectors(organizationId: string, projectId: string): EnterpriseConnectorRecord[] {
    return [...this.connectors.values()].filter(
      (c) => c.organizationId === organizationId && c.projectId === projectId,
    );
  }

  public registerConnector(params: {
    readonly organizationId: string;
    readonly projectId: string;
    readonly kind: EnterpriseConnectorKind;
    readonly name: string;
    readonly configSummary: Record<string, string | boolean>;
    readonly isLocalTestAdapter: boolean;
  }): EnterpriseConnectorRecord {
    const nowIso = new Date().toISOString();
    const record: EnterpriseConnectorRecord = {
      connectorId: `conn_${crypto.randomUUID().slice(0, 10)}`,
      organizationId: params.organizationId,
      projectId: params.projectId,
      kind: params.kind,
      name: params.name,
      configSummary: { ...params.configSummary },
      status: params.isLocalTestAdapter ? 'ACTIVE_LOCAL_TEST_ADAPTER' : 'BLOCKED_BY_EXTERNAL_DEPENDENCY',
      isLiveProductionVerified: false,
      blockerReason: params.isLocalTestAdapter ? null : 'External enterprise credentials not provisioned.',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };
    this.connectors.set(record.connectorId, record);
    return record;
  }

  public deleteConnector(organizationId: string, connectorId: string): boolean {
    const rec = this.connectors.get(connectorId);
    if (!rec || rec.organizationId !== organizationId) return false;
    return this.connectors.delete(connectorId);
  }
}

/**
 * PHASE 11 — SPEECH INTELLIGENCE CONTRACTS
 */

export type SpeechCapabilityId =
  | 'speech.asr'
  | 'speech.diarization'
  | 'speech.alignment'
  | 'speech.translation'
  | 'speech.subtitles'
  | 'speech.meeting_intelligence'
  | 'speech.conversation_analytics'
  | 'speech.semantic_indexing'
  | 'speech.structured_extraction';

export interface CapabilityDescriptor {
  readonly capabilityId: SpeechCapabilityId;
  readonly capabilityVersion: string;
  readonly displayName: string;
  readonly qualityStatus: 'VERIFIED' | 'PARTIAL' | 'BETA' | 'EXPERIMENTAL';
  readonly workerPool: string;
  readonly dependencies: readonly SpeechCapabilityId[];
  readonly availabilityStatus: 'AVAILABLE_LOCAL' | 'LOCAL_RULE_ADAPTER' | 'REQUIRES_EXTERNAL_GPU';
  readonly unitCostMinorPerMinute: number;
}

export interface SpeechCapabilityDescriptor {
  readonly capabilityId: SpeechCapabilityId;
  readonly capabilityVersion: string;
  readonly displayName: string;
  readonly description?: string;
  readonly supportedLanguages?: readonly string[];
  readonly executionMode?: string;
  readonly qualityStatus?: 'VERIFIED' | 'PARTIAL' | 'BETA' | 'EXPERIMENTAL';
  readonly workerPool?: string;
  readonly dependencies?: readonly SpeechCapabilityId[];
  readonly availabilityStatus?: 'AVAILABLE_LOCAL' | 'LOCAL_RULE_ADAPTER' | 'REQUIRES_EXTERNAL_GPU';
  readonly unitCostMinorPerMinute?: number;
}

export interface WebhookConnectorRecord {
  readonly connectorId: string;
  readonly tenantId?: string;
  readonly name?: string;
  readonly endpointUrl?: string;
  readonly events?: readonly string[];
  readonly enabled?: boolean;
  readonly createdAtIso?: string;
  readonly webhookId?: string;
  readonly url?: string;
  readonly active?: boolean;
}

export interface EnterpriseConnectorRecord {
  readonly connectorId: string;
  readonly kind: 'OBJECT_STORAGE' | 'OIDC_SSO' | 'EVENT_BUS';
  readonly name: string;
  readonly status: 'CONNECTED' | 'REQUIRES_CONFIGURATION' | 'DISABLED';
  readonly blockerReason: string;
}

export interface GranularProcessingConsent {
  readonly allowTranscribe: boolean;
  readonly allowStoreTranscript: boolean;
  readonly allowRetainAudio: boolean;
  readonly allowDiarization: boolean;
  readonly allowTranslation: boolean;
  readonly allowMeetingIntelligence: boolean;
  readonly allowAnalytics: boolean;
  readonly allowEmbeddings: boolean;
  readonly allowStructuredExtraction: boolean;
  readonly allowRetainDerivedArtifacts: boolean;
  readonly allowModelTraining: boolean;
  readonly allowResearchPublication: boolean;
}

export interface IntelligenceJobRecord {
  readonly jobId: string;
  readonly tenantId: string;
  readonly recordingId: string;
  readonly status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'PARTIAL_SUCCESS' | 'FAILED' | 'CANCELED';
  readonly requestedCapabilities: readonly SpeechCapabilityId[];
  readonly completedCapabilities: readonly SpeechCapabilityId[];
  readonly failedCapabilities: readonly {
    readonly capabilityId: SpeechCapabilityId;
    readonly errorCode: string;
    readonly message: string;
  }[];
  readonly totalActualCostMinor: number;
  readonly createdAtIso: string;
}

export type SpeechArtifactType =
  | 'DIARIZATION'
  | 'ALIGNMENT'
  | 'TRANSLATION'
  | 'SUBTITLES'
  | 'MEETING_INTELLIGENCE'
  | 'STRUCTURED_EXTRACTION'
  | 'CONVERSATION_ANALYTICS';

export interface SpeechArtifactRecord {
  readonly artifactId: string;
  readonly jobId: string;
  readonly tenantId: string;
  readonly recordingId: string;
  readonly capabilityId: SpeechCapabilityId;
  readonly artifactType: SpeechArtifactType;
  readonly slug: string;
  readonly payload: unknown;
  readonly createdAtIso: string;
}

export interface DiarizationSpeakerSummary {
  readonly speakerId: string;
  readonly totalDurationSec: number;
  readonly segmentCount: number;
}

export interface DiarizationSegmentItem {
  readonly segmentId: string;
  readonly speakerId: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly overlap: boolean;
  readonly confidence: number | null;
}

export interface DiarizationResultPayload {
  readonly recordingId: string;
  readonly biometricIdentityClaimed: false;
  readonly speakers: readonly DiarizationSpeakerSummary[];
  readonly segments: readonly DiarizationSegmentItem[];
  readonly unassignedDurationSec: number;
  readonly provenance: {
    readonly modelId: string;
    readonly modelVersion: string;
    readonly adapterKind: 'LOCAL_CPU_ONNX_EMBEDDING_AHC';
  };
}

export interface AlignmentResultPayload {
  readonly alignedCount: number;
  readonly unalignedCount: number;
  readonly words: readonly {
    readonly wordId: string;
    readonly originalToken: string;
    readonly alignmentStatus: 'ALIGNED' | 'UNALIGNED';
    readonly startSec: number | null;
    readonly endSec: number | null;
    readonly unalignedReason: string | null;
  }[];
}

export interface TranslationResultPayload {
  readonly adapterStatus: string;
  readonly sourcePreserved: true;
  readonly segments: readonly {
    readonly sourceText: string;
    readonly translatedText: string;
    readonly preservedNumbers: readonly string[];
    readonly negationPreserved: boolean;
  }[];
}

export interface SubtitleResultPayload {
  readonly exports: {
    readonly srt: string;
    readonly vtt: string;
    readonly json: string;
    readonly txt: string;
  };
}

export interface MeetingIntelligencePayload {
  readonly requiresCustomerReview: boolean;
  readonly promptInjectionAttemptsNeutralized: number;
  readonly hallucinationCheck: {
    readonly unsupportedStatementsRemoved: number;
  };
  readonly summary: readonly {
    readonly text: string;
    readonly observationClass: string;
    readonly evidence: readonly {
      readonly segmentId: string;
      readonly startSec: number;
      readonly endSec: number;
    }[];
  }[];
  readonly actionItems: readonly {
    readonly description: string;
    readonly assigneeStatus: string;
    readonly responsibleSpeakerId: string | null;
    readonly dueDateStatus: string;
    readonly dueDateRawText: string | null;
  }[];
}

export interface StructuredExtractionPayload {
  readonly ambiguousOrReviewCount: number;
  readonly items: readonly {
    readonly fieldType: string;
    readonly extractedValue: unknown;
    readonly originalTextSpan: string;
    readonly validationStatus: 'VALID' | 'NEEDS_REVIEW' | 'AMBIGUOUS';
  }[];
}

export interface ConversationAnalyticsPayload {
  readonly psychologicalOrBiometricInferencesAllowed: false;
  readonly totalDurationSec: number;
  readonly silenceDurationSec: number;
  readonly overlapDurationSec: number;
  readonly questionCount: number;
}

export interface SemanticSearchResultItem {
  readonly recordingId: string;
  readonly segmentId: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly transcriptText: string;
  readonly retrievalMethod: string;
  readonly similarityScore: number;
  readonly similarityNotice: string;
}

export interface RealtimeIntelligenceEvent {
  readonly eventId: string;
  readonly sequenceNumber: number;
  readonly eventType: string;
  readonly payload: Record<string, unknown>;
  readonly timestampIso: string;
}

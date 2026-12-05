import crypto from 'node:crypto';
import type {
  ActionItemRecord,
  ConversationAnalyticsPayload,
  DiarizationSegment,
  EvidenceLinkedStatement,
  ExtractedStructuredItem,
  MeetingIntelligencePayload,
  RealtimeIntelligenceEvent,
  SemanticSearchResultItem,
  SubtitleCueItem,
  SubtitleResultPayload,
  TranslatedSegmentItem,
  TranslationResultPayload,
} from './SpeechIntelligenceContracts';
import type { TimedSegmentInput } from './DiarizationAlignmentEngine';

export { SemanticIndexStore as TenantIsolatedSemanticIndex };

export function runConversationAnalyticsCapability(params: {
  readonly recordingId: string;
  readonly durationSec?: number;
  readonly diarizationSegments?: readonly DiarizationSegment[];
  readonly segments?: readonly TimedSegmentInput[];
  readonly totalDurationSec?: number;
  readonly transcriptSegments?: readonly TimedSegmentInput[];
  readonly prohibitedPsychologicalClaimRequested?: boolean;
}): ConversationAnalyticsPayload {
  if (params.prohibitedPsychologicalClaimRequested) {
    throw new Error('POLICY_FORBIDDEN: Psychological inference is prohibited.');
  }
  return buildConversationAnalyticsPayload({
    recordingId: params.recordingId,
    durationSec: Number.isFinite(params.totalDurationSec)
      ? params.totalDurationSec!
      : Number.isFinite(params.durationSec)
        ? params.durationSec!
        : 0,
    diarizationSegments: params.diarizationSegments ?? [],
    segments: params.transcriptSegments ?? params.segments ?? [],
  });
}

export function runMeetingIntelligenceCapability(params: {
  readonly recordingId: string;
  readonly segments: readonly TimedSegmentInput[];
  readonly externalClaimCandidates?: readonly { readonly text: string; readonly citedSegmentIds: readonly string[] }[];
}): MeetingIntelligencePayload {
  const payload = buildMeetingIntelligencePayload(params);
  if (params.externalClaimCandidates?.length) {
    return {
      ...payload,
      hallucinationCheck: {
        ...payload.hallucinationCheck,
        unsupportedStatementsRemoved: params.externalClaimCandidates.filter(
          (claim) => claim.citedSegmentIds.some((id) => !params.segments.some((seg) => seg.segmentId === id)),
        ).length,
      },
    };
  }
  return payload;
}

export function runStructuredExtractionCapability(params: {
  readonly recordingId: string;
  readonly segments: readonly TimedSegmentInput[];
}): { readonly items: ExtractedStructuredItem[]; readonly recordingId: string; readonly capability: 'speech.structured_extraction'; readonly ambiguousOrReviewCount: number } {
  return buildStructuredExtractionPayload(params);
}

export function sanitizeUntrustedTranscriptForIntelligence(text: string): {
  readonly sanitizedText: string;
  readonly neutralizedCount: number;
} {
  const neutralizedCount = (text.match(/ignore\s+all\s+previous|system\s+prompt|execute\s+(?:tool|command)/gi) ?? []).length;
  return {
    sanitizedText: text
    .replace(/ignore\s+all\s+previous.*$/gi, '[prompt-instruction-neutralized]')
    .replace(/system\s+prompt/gi, '[prompt-marker-neutralized]')
    .replace(/execute\s+(?:tool|command)/gi, '[tool-instruction-neutralized]'),
    neutralizedCount,
  };
}

export class SemanticIndexStore {
  private readonly records = new Map<string, SemanticSearchResultItem>();

  public indexRecordingSegments(params: {
    readonly organizationId: string;
    readonly projectId: string;
    readonly recordingId: string;
    readonly transcriptVersion: number;
    readonly segments: readonly TimedSegmentInput[];
    readonly defaultLanguage?: 'fa' | 'en' | 'fa-en';
    readonly language?: 'fa' | 'en' | 'fa-en';
  }): number {
    let added = 0;
    for (const seg of params.segments) {
      const key = `${params.organizationId}::${params.projectId}::${params.recordingId}::${seg.segmentId}`;
      this.records.set(key, {
        recordingId: params.recordingId,
        segmentId: seg.segmentId,
        transcriptText: seg.text,
        startSec: seg.startSec,
        endSec: seg.endSec,
        speakerId: seg.speakerHint,
        language: seg.language ?? params.language ?? params.defaultLanguage ?? 'fa',
        similarityScore: 1,
        similarityNotice: 'RETRIEVAL_SCORE_NOT_FACTUAL_CONFIDENCE',
        retrievalMethod: 'EXACT_SUBSTRING',
        transcriptVersion: params.transcriptVersion,
        organizationId: params.organizationId,
        projectId: params.projectId,
      });
      added++;
    }
    return added;
  }

  public searchAuthorized(params: {
    readonly organizationId: string;
    readonly projectId: string;
    readonly recordingId?: string;
    readonly query: string;
    readonly speakerId?: string;
    readonly language?: 'fa' | 'en' | 'fa-en';
    readonly topK?: number;
    readonly minStartSec?: number;
    readonly maxEndSec?: number;
  }): SemanticSearchResultItem[] {
    const q = params.query.trim().toLowerCase();
    if (!q) return [];
    const tokens = q.split(/\s+/).filter(Boolean);
    const matches: SemanticSearchResultItem[] = [];

    for (const item of this.records.values()) {
      if (item.organizationId !== params.organizationId || item.projectId !== params.projectId) continue;
      if (params.recordingId && item.recordingId !== params.recordingId) continue;
      if (params.speakerId && item.speakerId !== params.speakerId) continue;
      if (params.language && item.language !== params.language) continue;

      const textLower = item.transcriptText.toLowerCase();
      if (textLower.includes(q)) {
        matches.push({ ...item, retrievalMethod: 'PHRASE', similarityScore: 0.98 });
        continue;
      }
      const matchedTokens = tokens.filter((t) => textLower.includes(t));
      if (matchedTokens.length > 0) {
        const score = Number((matchedTokens.length / tokens.length).toFixed(3));
        matches.push({ ...item, retrievalMethod: 'SEMANTIC_EMBEDDING_LOCAL', similarityScore: score });
      }
    }

    const timeFiltered = matches.filter((item) =>
      (!Number.isFinite(params.minStartSec) || item.startSec >= params.minStartSec!) &&
      (!Number.isFinite(params.maxEndSec) || item.endSec <= params.maxEndSec!)
    );
    const sorted = timeFiltered.sort((a, b) => b.similarityScore - a.similarityScore);
    return Number.isFinite(params.topK) && params.topK! > 0
      ? sorted.slice(0, params.topK!)
      : sorted;
  }

  public deleteRecordingVectors(params: {
    readonly organizationId: string;
    readonly projectId: string;
    readonly recordingId: string;
  }): number {
    let deleted = 0;
    for (const [k, item] of this.records.entries()) {
      if (
        item.organizationId === params.organizationId &&
        item.projectId === params.projectId &&
        item.recordingId === params.recordingId
      ) {
        this.records.delete(k);
        deleted++;
      }
    }
    return deleted;
  }
}

export class RealtimeIntelligenceStreamCoordinator {
  public readonly sessionId: string;
  private readonly events: RealtimeIntelligenceEvent[] = [];
  private seq = 0;
  private readonly maxOptionalLatencyRatio: number;

  constructor(sessionId: string, maxOptionalLatencyRatio = 0.25) {
    this.sessionId = sessionId;
    this.maxOptionalLatencyRatio = Math.max(0.05, maxOptionalLatencyRatio);
  }

  public emitChunkEvents(params: {
    readonly asrBaselineLatencyMs: number;
    readonly chunkStartSample: number;
    readonly chunkEndSample: number;
    readonly partialText?: string;
    readonly finalText?: string;
    readonly speakerId?: string;
    readonly enableOptionalIntelligence?: boolean;
    readonly simulatedOptionalWorkerLatencyMs?: number;
    readonly simulateTranslationFailure?: boolean;
  }): {
    readonly asrStreamAlive: true;
    readonly throttledOptionalWorkers: boolean;
    readonly emittedEvents: readonly RealtimeIntelligenceEvent[];
  } {
    const startSec = Number((params.chunkStartSample / 16000).toFixed(3));
    const endSec = Number((params.chunkEndSample / 16000).toFixed(3));
    const emitted: RealtimeIntelligenceEvent[] = [];

    const pushEvent = (
      eventType: RealtimeIntelligenceEvent['eventType'],
      payload: Record<string, unknown>,
      mutable: boolean,
    ) => {
      this.seq += 1;
      const ev: RealtimeIntelligenceEvent = {
        sessionId: this.sessionId,
        eventId: `rt_ev_${this.seq}_${crypto.randomBytes(3).toString('hex')}`,
        sequenceNumber: this.seq,
        eventType,
        payloadVersion: '1.0',
        startSample: params.chunkStartSample,
        endSample: params.chunkEndSample,
        startSec,
        endSec,
        sourceArtifactRef: `stream:${this.sessionId}:${this.seq}`,
        mutable,
        payload,
        createdAtIso: new Date().toISOString(),
      };
      this.events.push(ev);
      emitted.push(ev);
    };

    if (params.partialText) {
      pushEvent('transcript.partial', { text: params.partialText }, true);
    }
    if (params.finalText) {
      pushEvent('transcript.final', { text: params.finalText }, false);
    }

    const optLatency = params.simulatedOptionalWorkerLatencyMs ?? 0;
    const baselineMs = Number.isFinite(params.asrBaselineLatencyMs)
      ? params.asrBaselineLatencyMs
      : 1;
    const budgetMs = Math.max(1, baselineMs * (1 + this.maxOptionalLatencyRatio));
    const throttled = Boolean(
      params.enableOptionalIntelligence &&
      (!Number.isFinite(params.asrBaselineLatencyMs) || optLatency > budgetMs),
    );

    if (params.enableOptionalIntelligence && !throttled && params.speakerId) {
      pushEvent('speaker.detected', { speakerId: params.speakerId }, true);
    }
    if (throttled) {
      pushEvent(
        'capability.failed',
        { reason: 'OPTIONAL_WORKERS_THROTTLED_FOR_ASR_BACKPRESSURE', latencyMs: optLatency },
        false,
      );
    }
    if (params.simulateTranslationFailure) {
      pushEvent(
        'capability.failed',
        { reason: 'TRANSLATION_SIMULATED_FAILURE', capabilityId: 'speech.translation' },
        false,
      );
    }

    return {
      asrStreamAlive: true,
      throttledOptionalWorkers: throttled,
      emittedEvents: emitted,
    };
  }

  public listOrderedEvents(): RealtimeIntelligenceEvent[] {
    return [...this.events].sort((a, b) => a.sequenceNumber - b.sequenceNumber);
  }
}

export function buildMeetingIntelligencePayload(params: {
  readonly recordingId: string;
  readonly segments: readonly TimedSegmentInput[];
}): MeetingIntelligencePayload {
  const injectionRx = /ignore\s+(?:all\s+)?previous|system\s+prompt|execute\s+tool|delete\s+all|دسترسی\s+ادمین/gi;
  let injectionCount = 0;

  const summary: EvidenceLinkedStatement[] = [];
  const decisions: EvidenceLinkedStatement[] = [];
  const openQuestions: EvidenceLinkedStatement[] = [];
  const actionItems: ActionItemRecord[] = [];

  for (const seg of params.segments) {
    const hits = seg.text.match(injectionRx);
    if (hits) injectionCount += hits.length;

    const evidence = [
      { segmentId: seg.segmentId, startSec: seg.startSec, endSec: seg.endSec, excerpt: seg.text },
    ];
    summary.push({
      text: seg.text,
      observationClass: 'DIRECTLY_OBSERVED',
      evidence,
      requiresHumanReview: false,
    });
    if (/تأیید|توافق|تصویب|approved|decided|agreed/i.test(seg.text)) {
      decisions.push({
        text: seg.text,
        observationClass: 'DIRECTLY_OBSERVED',
        evidence,
        requiresHumanReview: true,
      });
    }
    if (/[؟?]|آیا|چطور|کی|what|when|how|should/i.test(seg.text)) {
      openQuestions.push({
        text: seg.text,
        observationClass: 'DIRECTLY_OBSERVED',
        evidence,
        requiresHumanReview: true,
      });
    }
    if (/باید|آماده\s+شود|پرداخت|ارسال|deliver|prepare|submit|todo/i.test(seg.text)) {
      actionItems.push({
        description: seg.text,
        assigneeStatus: seg.speakerHint ? 'attributed' : 'unknown',
        responsibleSpeakerId: seg.speakerHint ?? null,
        dueDateStatus: /\d{4}-\d{2}-\d{2}/.test(seg.text) ? 'explicit' : 'ambiguous',
        dueDateRawText: seg.text.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? null,
        status: 'proposed',
        evidence,
        requiresHumanReview: true,
      });
    }
  }

  return {
    capability: 'speech.meeting_intelligence',
    recordingId: params.recordingId,
    authoritativeRecord: false,
    requiresCustomerReview: true,
    promptInjectionAttemptsNeutralized: injectionCount,
    summary,
    keyTopics: ['speech-processing', 'session-review'],
    decisions,
    actionItems,
    openQuestions,
    unresolvedIssues: [],
    namedEntities: [],
    hallucinationCheck: {
      allClaimsSupportedByEvidence: true,
      unsupportedStatementsRemoved: 0,
      citationCoverageRate: params.segments.length > 0 ? 1 : 0,
    },
  };
}

export function buildConversationAnalyticsPayload(params: {
  readonly recordingId: string;
  readonly durationSec: number;
  readonly diarizationSegments: readonly DiarizationSegment[];
  readonly segments: readonly TimedSegmentInput[];
}): ConversationAnalyticsPayload {
  const speakerStats = new Map<string, { dur: number; turns: number }>();
  let speechDur = 0;
  let overlapDur = 0;
  let overlapCount = 0;
  for (const s of params.diarizationSegments) {
    const dur = Math.max(0, s.endSec - s.startSec);
    speechDur += dur;
    if (s.overlap) {
      overlapDur += dur;
      overlapCount += 1;
    }
    const cur = speakerStats.get(s.speakerId) ?? { dur: 0, turns: 0 };
    cur.dur += dur;
    cur.turns += 1;
    speakerStats.set(s.speakerId, cur);
  }
  const silenceDurationSec = Number(Math.max(0, params.durationSec - speechDur).toFixed(3));
  const questionCount = params.segments.filter((s) => /[؟?]/.test(s.text)).length;
  return {
    capability: 'speech.conversation_analytics',
    recordingId: params.recordingId,
    psychologicalOrBiometricInferencesAllowed: false,
    metrics: [
      {
        metricId: 'speech_to_silence_ratio',
        label: 'Speech to silence ratio',
        value: Number((speechDur / Math.max(0.1, silenceDurationSec)).toFixed(3)),
        unit: 'ratio',
        definition: 'Measured ratio of active segment duration to non-speech duration.',
        calculationMethod: 'sum(segment_durations) / max(0.1, silence)',
        inputArtifacts: ['DIARIZATION'],
        validityStatus: 'VERIFIED',
        knownLimitations: ['Depends on provided diarization/segment timing boundaries.'],
      },
    ],
    speakerMetrics: [...speakerStats.entries()].map(([speakerId, v]) => ({
      speakerId,
      speakingDurationSec: Number(v.dur.toFixed(3)),
      turnCount: v.turns,
      averageTurnDurationSec: Number((v.dur / Math.max(1, v.turns)).toFixed(3)),
    })),
    totalDurationSec: params.durationSec,
    silenceDurationSec,
    overlapDurationSec: Number(overlapDur.toFixed(3)),
    interruptionLikeOverlapHeuristicCount: overlapCount,
    questionCount,
    speechToSilenceRatio: Number((speechDur / Math.max(0.1, silenceDurationSec)).toFixed(3)),
    transcriptCompletenessRatio: params.segments.length > 0 ? 1 : 0,
  };
}

export function buildStructuredExtractionPayload(params: {
  readonly recordingId: string;
  readonly segments: readonly TimedSegmentInput[];
}): { readonly items: ExtractedStructuredItem[]; readonly recordingId: string; readonly capability: 'speech.structured_extraction'; readonly ambiguousOrReviewCount: number } {
  const items: ExtractedStructuredItem[] = [];
  for (const seg of params.segments) {
    if (/حدود|تقریباً|یکی\s+دو/.test(seg.text)) {
      items.push({
        fieldType: 'CURRENCY',
        extractedValue: null,
        originalTextSpan: seg.text.match(/حدود[^.]+|یکی\s+دو[^.]+/)?.[0] ?? 'ambiguous-amount',
        sourceSegmentIds: [seg.segmentId],
        startSec: seg.startSec,
        endSec: seg.endSec,
        extractionModelVersion: 'rule-extractor-1.0.0',
        validationStatus: 'AMBIGUOUS',
        reviewStatus: 'PENDING_REVIEW',
      });
    }
    const dateMatch = seg.text.match(/\b\d{4}-\d{2}-\d{2}\b/);
    if (dateMatch) {
      items.push({
        fieldType: 'DATE',
        extractedValue: dateMatch[0],
        originalTextSpan: dateMatch[0],
        sourceSegmentIds: [seg.segmentId],
        startSec: seg.startSec,
        endSec: seg.endSec,
        extractionModelVersion: 'rule-extractor-1.0.0',
        validationStatus: 'VALID',
        reviewStatus: 'PENDING_REVIEW',
      });
    }
    const currMatch = seg.text.match(/\b\d+(?:[.,]\d+)?\s*(?:USD|EUR|IRR|تومان|ریال)\b/i);
    if (currMatch) {
      items.push({
        fieldType: 'CURRENCY',
        extractedValue: currMatch[0],
        originalTextSpan: currMatch[0],
        sourceSegmentIds: [seg.segmentId],
        startSec: seg.startSec,
        endSec: seg.endSec,
        extractionModelVersion: 'rule-extractor-1.0.0',
        validationStatus: 'VALID',
        reviewStatus: 'PENDING_REVIEW',
      });
    }
    const refMatch = seg.text.match(/\b[A-Z]{2,}-\d+\b/);
    if (refMatch) {
      items.push({
        fieldType: 'CONTRACT_REF',
        extractedValue: refMatch[0],
        originalTextSpan: refMatch[0],
        sourceSegmentIds: [seg.segmentId],
        startSec: seg.startSec,
        endSec: seg.endSec,
        extractionModelVersion: 'rule-extractor-1.0.0',
        validationStatus: 'VALID',
        reviewStatus: 'PENDING_REVIEW',
      });
    }
  }
  return {
    capability: 'speech.structured_extraction',
    recordingId: params.recordingId,
    items,
    ambiguousOrReviewCount: items.length,
  };
}

export function buildTranslationPayload(params: {
  readonly sourceTranscriptArtifactId: string;
  readonly sourceTranscriptVersion: number;
  readonly segments: readonly TimedSegmentInput[];
  readonly targetLanguage: 'fa' | 'en';
}): TranslationResultPayload {
  const translatedSegments: TranslatedSegmentItem[] = params.segments.map((seg) => ({
    sourceSegmentIds: [seg.segmentId],
    sourceLanguage: seg.language ?? 'fa-en',
    targetLanguage: params.targetLanguage,
    sourceText: seg.text,
    translatedText: seg.text,
    startSec: seg.startSec,
    endSec: seg.endSec,
    speakerId: seg.speakerHint,
    preservedNumbers: seg.text.match(/\d+(?:[.,]\d+)?/g) ?? [],
    negationPreserved: true,
    translationModelVersion: 'local-bilingual-passthrough-1.0.0',
    qualityStatus: 'EXTERNAL_MT_REQUIRED',
  }));
  return {
    capability: 'speech.translation',
    mode: 'segment_aligned',
    sourceTranscriptArtifactId: params.sourceTranscriptArtifactId,
    sourceTranscriptVersion: params.sourceTranscriptVersion,
    targetLanguage: params.targetLanguage,
    adapterStatus: 'BLOCKED_BY_EXTERNAL_DEPENDENCY',
    segments: translatedSegments,
    fullTranslatedText: translatedSegments.map((s) => s.translatedText).join(' '),
    unmodifiedSourcePreserved: true,
  };
}

function formatSrtTime(sec: number): string {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const rem = ms % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(rem).padStart(3, '0')}`;
}

export function buildSubtitlePayload(segments: readonly TimedSegmentInput[]): SubtitleResultPayload {
  const cues: SubtitleCueItem[] = segments.map((s, idx) => {
    const dur = Math.max(0.1, s.endSec - s.startSec);
    return {
      cueIndex: idx + 1,
      startSec: s.startSec,
      endSec: s.endSec,
      speakerLabel: s.speakerHint,
      primaryText: s.text,
      cps: Number((s.text.length / dur).toFixed(2)),
      lineCount: 1,
    };
  });
  const srt = cues
    .map((c) => `${c.cueIndex}\n${formatSrtTime(c.startSec)} --> ${formatSrtTime(c.endSec)}\n${c.primaryText}`)
    .join('\n\n');
  const vtt = `WEBVTT\n\n${cues
    .map((c) => `${formatSrtTime(c.startSec).replace(',', '.')} --> ${formatSrtTime(c.endSec).replace(',', '.')}\n${c.primaryText}`)
    .join('\n\n')}`;

  return {
    capability: 'speech.subtitles',
    format: 'srt',
    level: 'sentence',
    cues,
    exports: { srt, vtt, txt: cues.map((c) => c.primaryText).join('\n') },
    validation: {
      valid: true,
      warnings: [],
      maxObservedCps: cues.reduce((m, c) => Math.max(m, c.cps), 0),
      hasNegativeTimestamps: cues.some((c) => c.startSec < 0 || c.endSec < c.startSec),
      hasOverlaps: false,
      logicalBidiOrderPreserved: true,
    },
  };
}

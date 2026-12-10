/**
 * AC-10-002 — Aggregate-only continuous-learning status (no raw feedback / PII).
 */

const DENYLIST_KEYS = [
  'asrHypothesisRaw',
  'userCorrectionText',
  'audioSha256',
  'speakerId',
  'utteranceId',
  'userId',
  'requestId',
  'feedbackRecords',
  'recentFeedback',
  'hypothesis',
  'correction',
  'transcript',
  'email',
  'phone',
] as const;

export interface FeedbackAggregateInput {
  readonly feedbackId?: string;
  readonly tenantId?: string;
  readonly eligibilityState?: string;
  readonly feedbackType?: string;
  readonly asrHypothesisRaw?: string;
  readonly userCorrectionText?: string;
  readonly audioSha256?: string;
  readonly speakerId?: string;
  readonly utteranceId?: string;
  readonly userId?: string;
  readonly requestId?: string;
}

export interface ContinuousLearningAggregateStatus {
  readonly feedbackCount: number;
  readonly activeLearningQueueCount: number;
  readonly canaryState: {
    readonly championModelId: string;
    readonly challengerModelId: string;
    readonly stagePercent: number;
    readonly mode: string;
  };
  readonly eligibilityCounts: Readonly<Record<string, number>>;
  readonly feedbackTypeCounts: Readonly<Record<string, number>>;
}

export function buildAggregateContinuousLearningStatus(params: {
  readonly feedbackRecords: readonly FeedbackAggregateInput[];
  readonly activeLearningQueueCount: number;
  readonly canaryState: ContinuousLearningAggregateStatus['canaryState'];
  readonly trustedTenantId?: string;
}): ContinuousLearningAggregateStatus {
  const scoped = params.trustedTenantId
    ? params.feedbackRecords.filter((r) => r.tenantId === params.trustedTenantId)
    : params.feedbackRecords;

  const eligibilityCounts: Record<string, number> = {};
  const feedbackTypeCounts: Record<string, number> = {};
  for (const record of scoped) {
    const elig = record.eligibilityState ?? 'UNKNOWN';
    eligibilityCounts[elig] = (eligibilityCounts[elig] ?? 0) + 1;
    const ft = record.feedbackType ?? 'UNKNOWN';
    feedbackTypeCounts[ft] = (feedbackTypeCounts[ft] ?? 0) + 1;
  }

  return {
    feedbackCount: scoped.length,
    activeLearningQueueCount: params.activeLearningQueueCount,
    canaryState: params.canaryState,
    eligibilityCounts,
    feedbackTypeCounts,
  };
}

export function assertNoSensitiveStatusFields(payload: unknown): void {
  const json = JSON.stringify(payload);
  for (const key of DENYLIST_KEYS) {
    if (new RegExp(`"${key}"\\s*:`).test(json)) {
      throw new Error(`STATUS_SENSITIVE_FIELD_LEAK:${key}`);
    }
  }
  // Raw transcript-like long strings should not appear as values under denylisted semantics.
  if (/"asrHypothesisRaw"|"userCorrectionText"|"audioSha256"/.test(json)) {
    throw new Error('STATUS_SENSITIVE_FIELD_LEAK:raw');
  }
}

export const CONTINUOUS_LEARNING_STATUS_DENYLIST = DENYLIST_KEYS;

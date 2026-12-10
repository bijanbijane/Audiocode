const FORBIDDEN_STATUS_KEYS = [
  'recentFeedback',
  'asrHypothesisRaw',
  'userCorrectionText',
  'userId',
  'requestId',
  'utteranceId',
  'audioSha256',
  'speakerId',
  'cohortName',
  'tenantId',
  'feedbackRecords',
  'items',
  'samples',
  'debug',
] as const;

export type ContinuousLearningPublicStatus = {
  readonly feedbackCount: number;
  readonly activeLearningQueueCount: number;
  readonly canaryState: unknown;
};

/** AC-06-002: allowlisted aggregate-only status projection. */
export function buildContinuousLearningPublicStatus(input: {
  readonly feedbackCount: number;
  readonly activeLearningQueueCount: number;
  readonly canaryState: unknown;
}): ContinuousLearningPublicStatus {
  return {
    feedbackCount: input.feedbackCount,
    activeLearningQueueCount: input.activeLearningQueueCount,
    canaryState: input.canaryState,
  };
}

export function assertNoSensitiveContinuousLearningStatusKeys(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return ['payload_not_object'];
  }
  const keys = Object.keys(payload as Record<string, unknown>);
  return FORBIDDEN_STATUS_KEYS.filter((k) => keys.includes(k));
}

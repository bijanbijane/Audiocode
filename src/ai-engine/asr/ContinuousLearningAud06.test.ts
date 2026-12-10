import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertNoSensitiveContinuousLearningStatusKeys,
  buildContinuousLearningPublicStatus,
} from './ContinuousLearningStatusProjection';
import { resolveTrustedFeedbackTenantId } from './ContinuousLearningTenantPolicy';
import { resolveAudioRetentionConsent } from './ContinuousLearningConsentPolicy';

test('AC-06-002: public status is aggregate-only (no raw feedback keys)', () => {
  const status = buildContinuousLearningPublicStatus({
    feedbackCount: 3,
    activeLearningQueueCount: 1,
    canaryState: { phase: 'idle' },
  });
  assert.deepEqual(Object.keys(status).sort(), [
    'activeLearningQueueCount',
    'canaryState',
    'feedbackCount',
  ]);
  assert.deepEqual(assertNoSensitiveContinuousLearningStatusKeys(status), []);
  assert.ok(
    assertNoSensitiveContinuousLearningStatusKeys({
      ...status,
      recentFeedback: [{ asrHypothesisRaw: 'x', userCorrectionText: 'y', userId: 'u' }],
    }).includes('recentFeedback'),
  );
});

test('AC-06-004: spoof body.tenantId rejected; omit uses auth tenant', () => {
  const spoof = resolveTrustedFeedbackTenantId({
    trustedOwnerId: 'owner-A',
    bodyTenantId: 'owner-B',
  });
  assert.equal(spoof.ok, false);
  const omit = resolveTrustedFeedbackTenantId({ trustedOwnerId: 'owner-A' });
  assert.equal(omit.ok, true);
  if (omit.ok) assert.equal(omit.tenantId, 'owner-A');
  const equal = resolveTrustedFeedbackTenantId({
    trustedOwnerId: 'owner-A',
    bodyTenantId: 'owner-A',
  });
  assert.equal(equal.ok, true);
});

test('AC-06-005: retention consent opt-in only on explicit true', () => {
  assert.equal(resolveAudioRetentionConsent(undefined), false);
  assert.equal(resolveAudioRetentionConsent(null), false);
  assert.equal(resolveAudioRetentionConsent(false), false);
  assert.equal(resolveAudioRetentionConsent('true'), false);
  assert.equal(resolveAudioRetentionConsent(1), false);
  assert.equal(resolveAudioRetentionConsent(true), true);
});

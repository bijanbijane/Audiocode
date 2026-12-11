import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isStudioNextStepCtaVisible,
  labelsForStudioNextStepPhase,
  resolveStudioNextStepPhase,
} from './studioNextStepProgression';

test('resolveStudioNextStepPhase: empty tokens → SHAHAB_ASR', () => {
  assert.equal(
    resolveStudioNextStepPhase({ tokenCount: 0, hamtaStatus: 'IDLE', hasEdlSnapshot: false }),
    'SHAHAB_ASR',
  );
});

test('resolveStudioNextStepPhase: tokens without completed Hamta → HAMTA_ALIGN', () => {
  assert.equal(
    resolveStudioNextStepPhase({ tokenCount: 12, hamtaStatus: 'IDLE', hasEdlSnapshot: false }),
    'HAMTA_ALIGN',
  );
  assert.equal(
    resolveStudioNextStepPhase({ tokenCount: 12, hamtaStatus: 'FAILED', hasEdlSnapshot: false }),
    'HAMTA_ALIGN',
  );
});

test('resolveStudioNextStepPhase: completed/degraded Hamta → SMART_EDIT', () => {
  assert.equal(
    resolveStudioNextStepPhase({
      tokenCount: 12,
      hamtaStatus: 'COMPLETED',
      hasEdlSnapshot: false,
    }),
    'SMART_EDIT',
  );
  assert.equal(
    resolveStudioNextStepPhase({
      tokenCount: 12,
      hamtaStatus: 'DEGRADED',
      hasEdlSnapshot: false,
    }),
    'SMART_EDIT',
  );
});

test('resolveStudioNextStepPhase: EDL present → FINAL_CONFIRM', () => {
  assert.equal(
    resolveStudioNextStepPhase({
      tokenCount: 12,
      hamtaStatus: 'COMPLETED',
      hasEdlSnapshot: true,
    }),
    'FINAL_CONFIRM',
  );
});

test('FINAL_CONFIRM hides next-step CTA; labels mention Hamta and third engine', () => {
  assert.equal(isStudioNextStepCtaVisible('FINAL_CONFIRM'), false);
  assert.equal(isStudioNextStepCtaVisible('HAMTA_ALIGN'), true);
  assert.match(labelsForStudioNextStepPhase('HAMTA_ALIGN').ariaFa, /همتا/);
  assert.match(labelsForStudioNextStepPhase('HAMTA_ALIGN').helperEn, /CTC|segment/i);
  assert.doesNotMatch(
    labelsForStudioNextStepPhase('HAMTA_ALIGN').helperEn,
    /word-level alignment with HAMTA\.?$/i,
  );
  assert.match(labelsForStudioNextStepPhase('SMART_EDIT').ariaFa, /موتور سوم|تدوین/);
});

test('FINAL_CONFIRM copy routes human approval to EDL / Engine III review', () => {
  const labels = labelsForStudioNextStepPhase('FINAL_CONFIRM');
  assert.match(labels.helperFa, /بازبینی EDL|موتور سوم/);
  assert.match(labels.helperEn, /EDL review|Engine III/i);
  assert.match(labels.ariaEn, /EDL review|Engine III/i);
  assert.doesNotMatch(labels.helperEn, /suggestions panel/i);
});

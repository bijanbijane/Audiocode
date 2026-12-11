import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHeaderWorkflowSteps,
  deriveStudioWorkflowStep,
  describeActiveWorkflowStep,
  resolveActiveStudioWorkflowStep,
} from './useStudioWorkflowStage';

test('AUDIT-011: resolveActiveStudioWorkflowStep equals deriveStudioWorkflowStep', () => {
  const input = {
    hasAudioLoaded: true,
    hasTranscriptWords: true,
    exportDone: false,
    userOverride: null as null,
  };
  assert.equal(resolveActiveStudioWorkflowStep(input), deriveStudioWorkflowStep(input));
  assert.equal(resolveActiveStudioWorkflowStep(input), 'review');
});

test('AUDIT-011: header steps preserve Source→Transcribe→Review→Export labels', () => {
  const steps = buildHeaderWorkflowSteps({
    isFa: false,
    hasAudioLoaded: true,
    hasTranscriptWords: false,
    reviewDone: false,
    exportDone: false,
  });
  assert.deepEqual(
    steps.map((s) => s.id),
    ['file', 'transcribe', 'review', 'export'],
  );
  assert.equal(steps[0].label, 'Source');
  assert.equal(steps[0].done, true);
  assert.equal(steps[1].done, false);
});

test('AUDIT-011: stage description remains export-preset coaching copy', () => {
  assert.match(describeActiveWorkflowStep('export', false), /preset/i);
});

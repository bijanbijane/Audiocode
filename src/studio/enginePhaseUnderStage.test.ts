import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  describeEnginePhaseChip,
  enginePhasesForWorkflowStage,
} from './enginePhaseUnderStage.ts';

test('UX-001: transcribe nests SHAHAB only; review nests align/edit/confirm', () => {
  assert.deepEqual(enginePhasesForWorkflowStage('transcribe'), ['SHAHAB_ASR']);
  assert.deepEqual(enginePhasesForWorkflowStage('review'), [
    'HAMTA_ALIGN',
    'SMART_EDIT',
    'FINAL_CONFIRM',
  ]);
  assert.deepEqual(enginePhasesForWorkflowStage('file'), []);
  assert.deepEqual(enginePhasesForWorkflowStage('export'), []);
});

test('UX-001: engine phase chips are bilingual', () => {
  assert.match(describeEnginePhaseChip('HAMTA_ALIGN', true), /همتا/);
  assert.match(describeEnginePhaseChip('HAMTA_ALIGN', false), /HAMTA/i);
});

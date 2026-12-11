import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveStudioWorkflowStep,
  studioWorkflowStepLabel,
} from './deriveStudioWorkflowStep';

test('R2 deriveStudioWorkflowStep progresses Source→Transcribe→Review→Export', () => {
  assert.equal(
    deriveStudioWorkflowStep({
      hasAudioLoaded: false,
      hasTranscriptWords: false,
      exportDone: false,
    }),
    'file',
  );
  assert.equal(
    deriveStudioWorkflowStep({
      hasAudioLoaded: true,
      hasTranscriptWords: false,
      exportDone: false,
    }),
    'transcribe',
  );
  assert.equal(
    deriveStudioWorkflowStep({
      hasAudioLoaded: true,
      hasTranscriptWords: true,
      exportDone: false,
    }),
    'review',
  );
  assert.equal(
    deriveStudioWorkflowStep({
      hasAudioLoaded: true,
      hasTranscriptWords: true,
      exportDone: true,
    }),
    'export',
  );
});

test('R2 user override wins until cleared', () => {
  assert.equal(
    deriveStudioWorkflowStep({
      hasAudioLoaded: true,
      hasTranscriptWords: true,
      exportDone: false,
      userOverride: 'file',
    }),
    'file',
  );
});

test('R2 stage labels match blueprint Source/Transcribe/Review/Export', () => {
  assert.equal(studioWorkflowStepLabel('file', false), 'Source');
  assert.equal(studioWorkflowStepLabel('transcribe', true), 'رونویسی');
  assert.equal(studioWorkflowStepLabel('review', false), 'Review');
  assert.equal(studioWorkflowStepLabel('export', false), 'Export');
});

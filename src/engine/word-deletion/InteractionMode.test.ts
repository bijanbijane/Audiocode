import test from 'node:test';
import assert from 'node:assert/strict';
import { InteractionModeController } from './InteractionModeController';

test('new sessions default to NAVIGATION and reset deterministically', () => {
  const controller = new InteractionModeController();
  assert.equal(controller.getMode(), 'NAVIGATION');
  assert.equal(controller.setMode('EDIT', {
    projectId: 'project-1',
    transcriptAvailable: true,
  })?.toMode, 'EDIT');
  const reset = controller.reset({ projectId: 'project-2', nowMs: 1000 });
  assert.equal(reset.fromMode, 'EDIT');
  assert.equal(reset.toMode, 'NAVIGATION');
  assert.equal(reset.projectId, 'project-2');
  assert.equal(controller.getRevision(), reset.revision);
});

test('mode transitions are idempotent', () => {
  const controller = new InteractionModeController();
  assert.equal(controller.setMode('NAVIGATION', {
    projectId: 'project-1',
    transcriptAvailable: true,
  }), null);
  assert.equal(controller.isIdempotentTransition('NAVIGATION'), true);
  assert.ok(controller.setMode('EDIT', {
    projectId: 'project-1',
    transcriptAvailable: true,
  }));
  assert.equal(controller.setMode('EDIT', {
    projectId: 'project-1',
    transcriptAvailable: true,
  }), null);
});

test('EDIT requires project and transcript context', () => {
  const controller = new InteractionModeController();
  assert.equal(controller.setMode('EDIT', {
    projectId: null,
    transcriptAvailable: true,
  }), null);
  assert.equal(controller.setMode('EDIT', {
    projectId: 'project-1',
    transcriptAvailable: false,
  }), null);
  assert.equal(controller.getMode(), 'NAVIGATION');
});

test('destructive permissions are denied in NAVIGATION and allowed in valid EDIT context', () => {
  const controller = new InteractionModeController();
  const base = {
    projectAvailable: true,
    transcriptAvailable: true,
    operationInProgress: false,
    hasUndo: false,
    hasRedo: false,
  };
  assert.equal(controller.canPerform('WORD_DELETE', base).allowed, false);
  assert.equal(controller.canPerform('BATCH_DELETE', base).allowed, false);
  assert.equal(controller.canPerform('TIMELINE_SEEK', base).allowed, true);
  assert.equal(controller.canPerform('PLAYBACK_START', base).allowed, true);

  controller.setMode('EDIT', {
    projectId: 'project-1',
    transcriptAvailable: true,
  });
  assert.equal(controller.canPerform('WORD_DELETE', base).allowed, true);
  assert.equal(controller.canPerform('BATCH_DELETE', base).allowed, true);
  assert.equal(controller.canPerform('WORD_RESTORE', {
    ...base,
    targetDeleted: false,
  }).allowed, false);
  assert.equal(controller.canPerform('WORD_RESTORE', {
    ...base,
    targetDeleted: true,
  }).allowed, true);
});

test('playback and navigation remain independent from operation state', () => {
  const controller = new InteractionModeController();
  const context = {
    projectAvailable: true,
    transcriptAvailable: true,
    operationInProgress: true,
    hasUndo: true,
    hasRedo: true,
  };
  assert.equal(controller.canPerform('TIMELINE_SEEK', context).allowed, true);
  assert.equal(controller.canPerform('PLAYBACK_START', context).allowed, true);
  assert.equal(controller.canPerform('WORD_DELETE', context).allowed, false);
  assert.equal(controller.canPerform('UNDO', context).allowed, true);
  assert.equal(controller.canPerform('REDO', context).allowed, true);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldIgnoreGlobalStudioShortcut } from './isShortcutExcludedTarget';

/**
 * AC-04-001 acceptance: after Canvas handles Arrow (preventDefault+stopPropagation),
 * App global seek must not run — modeled as defaultPrevented / slider exclusion.
 */
test('AC-04-001: Arrow on canvas yields exactly one seek decision path', () => {
  let canvasSeek = 0;
  let globalSeek = 0;

  // Canvas path
  const canvasEvent = {
    key: 'ArrowRight',
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopPropagation() {},
  };
  canvasEvent.preventDefault();
  canvasEvent.stopPropagation();
  canvasSeek += 1;

  // App global path
  if (
    !shouldIgnoreGlobalStudioShortcut({
      defaultPrevented: canvasEvent.defaultPrevented,
      target: {
        tagName: 'CANVAS',
        getAttribute: (n: string) => (n === 'role' ? 'slider' : null),
        matches: () => false,
        closest: () => null,
      },
    })
  ) {
    globalSeek += 1;
  }

  assert.equal(canvasSeek, 1);
  assert.equal(globalSeek, 0);
});

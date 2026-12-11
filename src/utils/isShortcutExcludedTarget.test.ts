import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isShortcutExcludedTarget,
  shouldIgnoreGlobalStudioShortcut,
  type ShortcutTargetLike,
} from './isShortcutExcludedTarget';

function mockEl(partial: ShortcutTargetLike): ShortcutTargetLike {
  return {
    matches: () => false,
    closest: () => null,
    getAttribute: () => null,
    ...partial,
  };
}

test('AC-04-001: excludes inputs, textareas, buttons, links, and ARIA widgets', () => {
  assert.equal(isShortcutExcludedTarget(mockEl({ tagName: 'INPUT' })), true);
  assert.equal(isShortcutExcludedTarget(mockEl({ tagName: 'TEXTAREA' })), true);
  assert.equal(isShortcutExcludedTarget(mockEl({ tagName: 'SELECT' })), true);
  assert.equal(isShortcutExcludedTarget(mockEl({ tagName: 'BUTTON' })), true);
  assert.equal(
    isShortcutExcludedTarget(
      mockEl({
        tagName: 'A',
        getAttribute: (n) => (n === 'href' ? '/x' : null),
      }),
    ),
    true,
  );
  assert.equal(
    isShortcutExcludedTarget(
      mockEl({
        tagName: 'DIV',
        isContentEditable: true,
      }),
    ),
    true,
  );
  assert.equal(
    isShortcutExcludedTarget(
      mockEl({
        tagName: 'DIV',
        getAttribute: (n) => (n === 'role' ? 'slider' : null),
      }),
    ),
    true,
  );
  assert.equal(
    isShortcutExcludedTarget(
      mockEl({
        tagName: 'DIV',
        getAttribute: (n) => (n === 'role' ? 'tab' : null),
      }),
    ),
    true,
  );
  assert.equal(
    isShortcutExcludedTarget(
      mockEl({
        tagName: 'DIV',
        getAttribute: (n) => (n === 'role' ? 'menuitem' : null),
      }),
    ),
    true,
  );
});

test('AC-04-001: non-interactive surface is not excluded', () => {
  assert.equal(isShortcutExcludedTarget(mockEl({ tagName: 'DIV' })), false);
  assert.equal(isShortcutExcludedTarget(null), false);
});

test('AC-04-001: Space on button is ignored by global play/pause gate', () => {
  let playPauseCalls = 0;
  const event = {
    defaultPrevented: false,
    target: mockEl({ tagName: 'BUTTON' }),
  };
  if (!shouldIgnoreGlobalStudioShortcut(event)) {
    playPauseCalls += 1;
  }
  assert.equal(playPauseCalls, 0);
});

test('AC-04-001: defaultPrevented skips global seek even for body', () => {
  let seekCalls = 0;
  const event = {
    defaultPrevented: true,
    target: mockEl({ tagName: 'DIV' }),
  };
  if (!shouldIgnoreGlobalStudioShortcut(event)) {
    seekCalls += 1;
  }
  assert.equal(seekCalls, 0);
});

test('AC-04-001: canvas slider role is excluded so App does not double-seek', () => {
  const canvas = mockEl({
    tagName: 'CANVAS',
    getAttribute: (n) => (n === 'role' ? 'slider' : null),
  });
  assert.equal(isShortcutExcludedTarget(canvas), true);
  assert.equal(
    shouldIgnoreGlobalStudioShortcut({ defaultPrevented: false, target: canvas }),
    true,
  );
});

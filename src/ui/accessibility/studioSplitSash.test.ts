import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STUDIO_SPLIT_SASH_MAX_PX,
  STUDIO_SPLIT_SASH_MIN_PX,
  nextStudioSplitHeightFromKey,
} from './studioSplitSash';

test('AC-04-002: Arrow keys step sash height; Home/End hit bounds', () => {
  const stepped = nextStudioSplitHeightFromKey(82, 'ArrowDown');
  assert.ok(stepped !== null && stepped > 82);
  const up = nextStudioSplitHeightFromKey(82, 'ArrowUp');
  assert.ok(up !== null && up < 82);
  assert.equal(nextStudioSplitHeightFromKey(100, 'Home'), STUDIO_SPLIT_SASH_MIN_PX);
  assert.equal(nextStudioSplitHeightFromKey(100, 'End'), STUDIO_SPLIT_SASH_MAX_PX);
  assert.equal(nextStudioSplitHeightFromKey(STUDIO_SPLIT_SASH_MIN_PX, 'ArrowUp'), STUDIO_SPLIT_SASH_MIN_PX);
  assert.equal(nextStudioSplitHeightFromKey(STUDIO_SPLIT_SASH_MAX_PX, 'ArrowDown'), STUDIO_SPLIT_SASH_MAX_PX);
});

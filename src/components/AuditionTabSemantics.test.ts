import test from 'node:test';
import assert from 'node:assert/strict';
import { getNextRovingTabIndex } from '../studio/layoutUtils';

test('AC-04-005: Arrow navigation updates selected index and focus target id pairing', () => {
  const tabs = ['files', 'effects', 'history'] as const;
  const idx = 0;
  const nextIdx = getNextRovingTabIndex(idx, tabs.length, 'ArrowLeft', true, 'horizontal');
  assert.equal(nextIdx, 1);
  const nextId = tabs[nextIdx!];
  assert.equal(nextId, 'effects');
  // Simulated association contract used by AuditionSideDock / EdlReviewPanel
  const tabDomId = `audition-dock-tab-${nextId}`;
  const panelDomId = `audition-dock-panel-${nextId}`;
  assert.equal(tabDomId, 'audition-dock-tab-effects');
  assert.equal(panelDomId, 'audition-dock-panel-effects');
});

test('AC-04-005: Home/End bound tab focus relocation', () => {
  assert.equal(getNextRovingTabIndex(2, 3, 'Home', false), 0);
  assert.equal(getNextRovingTabIndex(0, 3, 'End', false), 2);
});

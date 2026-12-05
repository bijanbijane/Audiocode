import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSelectionZoom,
  getNextRovingTabIndex,
  resolveUnifiedSelectionBarModel,
  resolveViewportTier,
  shouldCollapseLeftRailByDefault,
  shouldRenderCloudModeToggle,
  shouldShowStudioWorkbenchChrome,
} from './layoutUtils.ts';

describe('studio/layoutUtils', () => {
  it('resolves mobile (<768), tablet (768..1023), and desktop (>=1024) tiers', () => {
    assert.equal(resolveViewportTier(390), 'mobile');
    assert.equal(resolveViewportTier(767), 'mobile');
    assert.equal(resolveViewportTier(768), 'tablet');
    assert.equal(resolveViewportTier(1023), 'tablet');
    assert.equal(resolveViewportTier(1024), 'desktop');
    assert.equal(resolveViewportTier(1440), 'desktop');
  });

  it('gates Cloud mode toggle strictly on cloudAsrConfigured', () => {
    assert.equal(shouldRenderCloudModeToggle(false), false);
    assert.equal(shouldRenderCloudModeToggle(true), true);
  });

  it('resolves unified selection bar model for words vs waveform range', () => {
    const empty = resolveUnifiedSelectionBarModel({
      selectedWordCount: 0,
      wordSpan: null,
      wordTrackId: null,
      waveformSelection: null,
    });
    assert.equal(empty.active, false);
    assert.equal(empty.kind, null);

    const words = resolveUnifiedSelectionBarModel({
      selectedWordCount: 1,
      wordSpan: { startSec: 1.2, endSec: 2.0, durationSec: 0.8 },
      wordTrackId: 'track-host',
      waveformSelection: { startSec: 1.2, endSec: 2.0, trackId: 'track-host', scope: 'all' },
    });
    assert.equal(words.active, true);
    assert.equal(words.kind, 'words');
    assert.equal(words.canEditSingleWord, true);
    assert.equal(words.durationSec, 0.8);

    const range = resolveUnifiedSelectionBarModel({
      selectedWordCount: 0,
      wordSpan: null,
      wordTrackId: null,
      waveformSelection: { startSec: 3.5, endSec: 5.2, trackId: 'track-guest', scope: 'track' },
    });
    assert.equal(range.active, true);
    assert.equal(range.kind, 'range');
    assert.equal(range.canEditSingleWord, false);
    assert.equal(range.trackId, 'track-guest');
    assert.equal(range.scope, 'track');
    assert.equal(range.durationSec, 1.7);
  });

  it('computes bounded selection zoom and clamps start position', () => {
    const { nextZoom, desiredStartSec } = computeSelectionZoom(12, 2.0, 4.0);
    assert.equal(nextZoom > 1 && nextZoom <= 12, true);
    assert.equal(desiredStartSec >= 0, true);
  });

  it('respects RTL arrow navigation order for roving tablist', () => {
    assert.equal(getNextRovingTabIndex(0, 4, 'ArrowLeft', true), 1);
    assert.equal(getNextRovingTabIndex(0, 4, 'ArrowRight', true), 3);
    assert.equal(getNextRovingTabIndex(0, 4, 'ArrowRight', false), 1);
    assert.equal(shouldCollapseLeftRailByDefault(1024), true);
    assert.equal(shouldCollapseLeftRailByDefault(1440), false);
    assert.equal(shouldShowStudioWorkbenchChrome(true, 'shahab'), false);
    assert.equal(shouldShowStudioWorkbenchChrome(true, 'studio'), true);
  });
});

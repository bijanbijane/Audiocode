import test from 'node:test';
import assert from 'node:assert/strict';
import {
  colorWithAlpha,
  computeClipVisualGainMultiplier,
  computeCursorAnchoredZoomViewStart,
  computeHannSpectralColumn,
  computeRulerTicks,
  computeWaveformViewport,
  followPlayheadViewportStart,
  formatRulerTimeLabel,
  hitTestSelectionTrimHandle,
  isTrackAudible,
} from './waveformCanvasLogic';
import type { Track } from '../contracts/v1_2';

const makeTrack = (overrides: Partial<Track> & { id: string }): Track => ({
  name: overrides.id,
  speakerLabel: overrides.id,
  syncGroupId: null,
  muted: false,
  solo: false,
  gainDb: 0,
  pan: 0,
  clips: [],
  ...overrides,
});

test('colorWithAlpha handles 3-digit hex, 6-digit hex, rgb(), and clamps alpha', () => {
  assert.equal(colorWithAlpha('#abc', 0.5), 'rgba(170, 187, 204, 0.5)');
  assert.equal(colorWithAlpha('#E5A13B', 0.25), 'rgba(229, 161, 59, 0.25)');
  assert.equal(colorWithAlpha('rgb(56, 189, 248)', 2), 'rgba(56, 189, 248, 1)');
  assert.equal(colorWithAlpha('rgba(10, 20, 30, 0.9)', -1), 'rgba(10, 20, 30, 0)');
});

test('computeWaveformViewport & computeCursorAnchoredZoomViewStart preserve pointer anchor', () => {
  const vp = computeWaveformViewport({
    totalDurationSec: 20,
    zoom: 4,
    manualViewStartSec: 8,
  });
  assert.equal(vp.visibleSec, 5);
  assert.equal(vp.viewStartSec, 8);
  assert.equal(vp.maxViewStartSec, 15);

  // Anchor at 50% of [8..13] => 10.5s. Zooming from 4x to 8x (visible=2.5s) should put start at 10.5 - 1.25 = 9.25s.
  const nextStart = computeCursorAnchoredZoomViewStart({
    oldViewStartSec: 8,
    oldZoom: 4,
    nextZoom: 8,
    anchorRatio: 0.5,
    totalDurationSec: 20,
  });
  assert.equal(nextStart, 9.25);
});

test('followPlayheadViewportStart keeps manual viewport steady until playhead leaves visible range', () => {
  assert.equal(
    followPlayheadViewportStart({
      currentViewStartSec: 5,
      playheadSec: 7.5,
      visibleSec: 5,
      totalDurationSec: 20,
    }),
    5,
  );
  const panned = followPlayheadViewportStart({
    currentViewStartSec: 5,
    playheadSec: 12,
    visibleSec: 5,
    totalDurationSec: 20,
  });
  assert.equal(panned, 11);
});

test('computeRulerTicks generates studio mm:ss labels with collision-free spacing', () => {
  assert.equal(formatRulerTimeLabel(0, false), '0:00');
  assert.equal(formatRulerTimeLabel(65.4, true), '1:05.4');
  assert.equal(formatRulerTimeLabel(3661, false), '1:01:01');
  assert.equal(formatRulerTimeLabel(65.4, true, true), '۱:۰۵.۴');
  const persianTicks = computeRulerTicks(0, 12, 560, 64, true);
  assert.equal(persianTicks[0]?.label, '۰:۰۰');

  const ticks = computeRulerTicks(0, 12, 560, 64);
  assert.ok(ticks.length >= 4 && ticks.length <= 9);
  assert.equal(ticks[0]?.label, '0:00');
  for (let i = 1; i < ticks.length; i++) {
    assert.ok(ticks[i].x - ticks[i - 1].x >= 50, 'Ruler ticks must not crowd/overlap');
  }
});

test('isTrackAudible honors both muted and solo across multi-track sessions', () => {
  const host = makeTrack({ id: 'host', solo: true });
  const guest = makeTrack({ id: 'guest', solo: false });
  assert.equal(isTrackAudible(host, [host, guest]), true);
  assert.equal(isTrackAudible(guest, [host, guest]), false);

  const mutedSolo = makeTrack({ id: 'host', solo: true, muted: true });
  assert.equal(isTrackAudible(mutedSolo, [mutedSolo, guest]), false);
});

test('computeClipVisualGainMultiplier honors clip mute, gainDb, and fadeIn/fadeOut', () => {
  const mutedMul = computeClipVisualGainMultiplier({
    clip: { muted: true, gainDb: 6, fadeInMs: 0, fadeOutMs: 0 },
    trackGainDb: 0,
    relSecInClip: 1,
    clipDurationSec: 4,
  });
  assert.equal(mutedMul, 0.14);

  const fadeStartMul = computeClipVisualGainMultiplier({
    clip: { muted: false, gainDb: 0, fadeInMs: 1000, fadeOutMs: 1000 },
    trackGainDb: 0,
    relSecInClip: 0.25,
    clipDurationSec: 4,
  });
  assert.ok(Math.abs(fadeStartMul - 0.25) < 1e-6);

  const boostedMul = computeClipVisualGainMultiplier({
    clip: { muted: false, gainDb: 6, fadeInMs: 0, fadeOutMs: 0 },
    trackGainDb: 0,
    relSecInClip: 2,
    clipDurationSec: 4,
  });
  assert.ok(boostedMul > 1.9 && boostedMul < 2.05);
});

test('hitTestSelectionTrimHandle selects the closest trim handle accurately on narrow selections', () => {
  const sel = { startSec: 4.0, endSec: 4.08, trackId: 'host', scope: 'all' as const };
  // Width=1000, visible=10 => sx0=400, sx1=408
  assert.equal(
    hitTestSelectionTrimHandle({
      pointerX: 398,
      selectedRangeSec: sel,
      viewStartSec: 0,
      visibleSec: 10,
      widthPx: 1000,
    }),
    'start',
  );
  assert.equal(
    hitTestSelectionTrimHandle({
      pointerX: 407,
      selectedRangeSec: sel,
      viewStartSec: 0,
      visibleSec: 10,
      widthPx: 1000,
    }),
    'end',
  );
  assert.equal(
    hitTestSelectionTrimHandle({
      pointerX: 430,
      selectedRangeSec: sel,
      viewStartSec: 0,
      visibleSec: 10,
      widthPx: 1000,
    }),
    null,
  );
});

test('computeHannSpectralColumn handles edge boundaries safely and keeps magnitudes in [0, 1]', () => {
  const sr = 16000;
  const pcm = new Float32Array(1024);
  for (let i = 0; i < pcm.length; i++) {
    pcm[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / sr);
  }
  const edgeCol = computeHannSpectralColumn({
    pcm,
    centerSample: 0,
    sampleRate: sr,
    bands: 10,
    windowSize: 128,
  });
  assert.equal(edgeCol.length, 10);
  for (const val of edgeCol) {
    assert.ok(Number.isFinite(val) && val >= 0 && val <= 1);
  }
  assert.ok(edgeCol.some((v) => v > 0.1), '440Hz tone should excite mid-low band');
});

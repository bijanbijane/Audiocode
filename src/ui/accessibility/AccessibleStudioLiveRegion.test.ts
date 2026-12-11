import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AccessibleStudioLiveRegion } from './AccessibleStudioLiveRegion';
import { AccessibleStudioNavigatorBridge } from './AccessibleStudioNavigatorBridge';
import { TimeMath } from '../../contracts/timebase.contract';
import type { PersianWordToken } from '../../contracts/v1_2';

test('AC-04-003: live region consumer is wired in markup', () => {
  const html = renderToStaticMarkup(
    React.createElement(AccessibleStudioLiveRegion, {
      isFa: true,
      tokens: [],
      sampleRate: 48000,
    }),
  );
  assert.match(html, /data-testid="accessible-studio-live-region"/);
  assert.match(html, /data-navigator-wired="true"/);
  assert.match(html, /aria-live/);
});

test('AC-04-003: navigation step produces announcement text for consumer', () => {
  const bridge = new AccessibleStudioNavigatorBridge(0);
  const tokens: PersianWordToken[] = [
    {
      id: 't1',
      trackId: 'trk',
      speakerName: 'میزبان',
      originalText: 'سلام',
      normalizedText: 'سلام',
      displayText: 'سلام',
      range: {
        startFlicks: TimeMath.secondsToFlicks(0),
        endFlicks: TimeMath.secondsToFlicks(0.4),
      },
      confidence: 0.95,
      alignmentSource: 'ASR',
      timingValid: true,
      alignmentGranularity: 'SEGMENT_LEVEL',
    },
  ];
  const step = bridge.navigateWordStep(tokens, 1, 48000, 1);
  assert.ok(step);
  assert.ok(step.message.includes('سلام'));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { IndexedTranscriptSearch, createSearchDebouncer } from './indexedTranscriptSearch';
import { searchTranscriptTokens } from './transcriptSync';
import { TimeMath } from '../contracts/timebase.contract';
import type { PersianWordToken } from '../contracts/v1_2';

function makeToken(i: number, text: string): PersianWordToken {
  return {
    id: `t${i}`,
    trackId: 'trk',
    speakerName: 'spk',
    originalText: text,
    normalizedText: text,
    displayText: text,
    range: {
      startFlicks: TimeMath.secondsToFlicks(i * 0.2),
      endFlicks: TimeMath.secondsToFlicks(i * 0.2 + 0.15),
    },
    confidence: 0.9,
    alignmentSource: 'ASR',
  };
}

test('AC-05-011: indexed search parity with full scan on sample set', () => {
  const tokens = [
    makeToken(0, 'سلام'),
    makeToken(1, 'دنیا'),
    makeToken(2, 'فارسی'),
    makeToken(3, 'سلامت'),
  ];
  const index = new IndexedTranscriptSearch(tokens);
  const q = 'سلام';
  const full = searchTranscriptTokens(tokens, q);
  const indexed = index.search(q);
  assert.deepEqual(new Set(indexed.matchedTokenIds), new Set(full.matchedTokenIds));
});

test('AC-05-011: 5000-token indexed search stays under 50ms budget', () => {
  const tokens = Array.from({ length: 5000 }, (_, i) =>
    makeToken(i, i % 17 === 0 ? 'آواپرداز' : `کلمه${i}`),
  );
  const index = new IndexedTranscriptSearch(tokens);
  const samples: number[] = [];
  for (let i = 0; i < 20; i++) {
    const t0 = performance.now();
    const res = index.search('آواپرداز');
    samples.push(performance.now() - t0);
    assert.ok(res.matchedTokenIds.length > 0);
  }
  samples.sort((a, b) => a - b);
  const p95 = samples[Math.floor(samples.length * 0.95)];
  assert.ok(p95 < 50, `expected p95 < 50ms, got ${p95.toFixed(2)}`);
});

test('AC-05-011: search debounce schedules once', async () => {
  const d = createSearchDebouncer(20);
  const seen: string[] = [];
  d.schedule('a', (v) => seen.push(v));
  d.schedule('ab', (v) => seen.push(v));
  d.schedule('abc', (v) => seen.push(v));
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(seen, ['abc']);
  d.cancel();
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assembleCanonicalSegments,
  joinCanonicalSegmentText,
} from './CanonicalSegmentAssembly';

test('AC-07-009: Persian + ZWNJ + Latin overlap rebuild equals rawText', () => {
  const assembled = assembleCanonicalSegments([
    {
      id: 'seg_0',
      index: 0,
      startSec: 0,
      endSec: 25,
      text: 'امروز درباره هوش\u200cمصنوعی',
    },
    {
      id: 'seg_1',
      index: 1,
      startSec: 23.5,
      endSec: 40,
      text: 'هوش\u200cمصنوعی و AI صحبت می‌کنیم',
    },
  ]);
  assert.equal(joinCanonicalSegmentText(assembled.canonicalSegments), assembled.rawText);
  assert.equal(assembled.rawText, 'امروز درباره هوش\u200cمصنوعی و AI صحبت می‌کنیم');
  assert.equal(assembled.rawChunkSegments[1].text, 'هوش\u200cمصنوعی و AI صحبت می‌کنیم');
  assert.ok(assembled.seamMap[1].trimmedPrefixWords >= 1);
  assert.doesNotMatch(assembled.rawText, /هوش\u200cمصنوعی هوش\u200cمصنوعی/);
});

test('AC-07-009: no overlap leaves texts intact', () => {
  const assembled = assembleCanonicalSegments([
    { id: 'a', index: 0, startSec: 0, endSec: 1, text: 'one two' },
    { id: 'b', index: 1, startSec: 2, endSec: 3, text: 'three four' },
  ]);
  assert.equal(assembled.rawText, 'one two three four');
  assert.equal(joinCanonicalSegmentText(assembled.canonicalSegments), assembled.rawText);
});

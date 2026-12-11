import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyReferrer,
  isAllowedEventName,
  sanitizeProps,
  normalizeSurface,
} from './contract';

test('allowlist accepts known analytics events only', () => {
  assert.equal(isAllowedEventName('page_view'), true);
  assert.equal(isAllowedEventName('auth_login'), true);
  assert.equal(isAllowedEventName('TRANSCRIPTION_COMPLETED'), false);
  assert.equal(isAllowedEventName('drop_table'), false);
});

test('sanitizeProps strips private content keys', () => {
  const cleaned = sanitizeProps({
    cta: 'trial',
    transcript: 'private speech',
    audio: 'blob',
    audioUrl: 'https://example/a.wav',
    projectContent: 'secret',
    okNum: 3,
  });
  assert.deepEqual(cleaned, { cta: 'trial', okNum: 3 });
});

test('normalizeSurface falls back to unknown', () => {
  assert.equal(normalizeSurface('studio'), 'studio');
  assert.equal(normalizeSurface('hack'), 'unknown');
});

test('classifyReferrer maps common sources', () => {
  assert.equal(classifyReferrer(null), 'direct');
  assert.equal(classifyReferrer('https://www.google.com/search?q=x'), 'search');
  assert.equal(classifyReferrer('https://twitter.com/x'), 'social');
  assert.equal(classifyReferrer('https://app.audiocode.example/studio'), 'internal');
});

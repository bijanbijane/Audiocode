import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BROWSER_MODEL_PROVIDER_PREREQUISITE_CODE,
  BrowserModelProviderPrerequisiteError,
  isLocalModelProviderUnavailable,
  mapPrepareFailureToPrerequisite,
} from './BrowserModelProviderPrerequisite';

test('AC-08-005 Path B: absent provider → typed LOCAL_MODEL_PROVIDER_REQUIRED', () => {
  const err = mapPrepareFailureToPrerequisite({
    networkOrHttpFailure: true,
    message: 'Failed to fetch',
  });
  assert.ok(err instanceof BrowserModelProviderPrerequisiteError);
  assert.equal(err.code, BROWSER_MODEL_PROVIDER_PREREQUISITE_CODE);
  assert.match(err.message, /Express|Companion|provider/i);
});

test('AC-08-005 Path B: HTTP 503 maps to prerequisite; unrelated failure does not', () => {
  const a = mapPrepareFailureToPrerequisite({ networkOrHttpFailure: true, httpStatus: 503 });
  assert.equal(a?.code, BROWSER_MODEL_PROVIDER_PREREQUISITE_CODE);
  assert.equal(mapPrepareFailureToPrerequisite({ networkOrHttpFailure: false }), null);
});

test('AC-08-005: isLocalModelProviderUnavailable detects fetch failures', () => {
  assert.equal(isLocalModelProviderUnavailable(new TypeError('Failed to fetch')), true);
  assert.equal(isLocalModelProviderUnavailable(new Error('INVALID_PREPARE_MANIFEST')), false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { installShenavaRizehInBrowser } from './BrowserPersianModelInstaller';
import { BROWSER_MODEL_PROVIDER_PREREQUISITE_CODE } from './BrowserModelProviderPrerequisite';
import type { LocalModelLifecycleManager } from './LocalModelLifecycleManager';

function fakeManager(): LocalModelLifecycleManager {
  return {
    getSnapshot: () => ({ initialized: true, activeModel: null } as never),
    initialize: async () => {},
  } as never;
}

test('AC-08-005 Path B: Native/Express absent → typed LOCAL_MODEL_PROVIDER_REQUIRED', async () => {
  const outcome = await installShenavaRizehInBrowser({
    browserModelDeliveryV2: false,
    modelManager: fakeManager(),
    fetchFn: async () => {
      throw new TypeError('Failed to fetch');
    },
  });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.errorCode, BROWSER_MODEL_PROVIDER_PREREQUISITE_CODE);
  assert.match(String(outcome.errorMessageEn), /Express|Companion|provider|LOCAL_MODEL_PROVIDER/i);
});

test('AC-08-005 Path B: HTTP 503 prepare → typed prerequisite', async () => {
  const outcome = await installShenavaRizehInBrowser({
    browserModelDeliveryV2: false,
    modelManager: fakeManager(),
    fetchFn: async () =>
      new Response(JSON.stringify({ error: 'unavailable' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      }),
  });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.errorCode, BROWSER_MODEL_PROVIDER_PREREQUISITE_CODE);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { sendAnalyticsEvents } from './AnalyticsBeacon';
import { USAGE_OPT_OUT_STORAGE_KEY } from '../platform/UsageMinimization';

test('AnalyticsBeacon respects usage opt-out and does not call fetch', async () => {
  let called = false;
  const storage = {
    getItem(key: string) {
      return key === USAGE_OPT_OUT_STORAGE_KEY ? '1' : null;
    },
  };
  const ok = await sendAnalyticsEvents(
    [{ eventName: 'page_view', surface: 'landing' }],
    {
      storage,
      fetchImpl: async () => {
        called = true;
        return new Response('{}', { status: 202 });
      },
    },
  );
  assert.equal(ok, false);
  assert.equal(called, false);
});

test('AnalyticsBeacon posts sanitized events to /platform-api analytics ingest', async () => {
  let calledUrl = '';
  let body: unknown = null;
  const ok = await sendAnalyticsEvents(
    [{
      eventName: 'cta_click',
      surface: 'landing',
      props: { cta: 'start', transcript: 'nope' },
      idempotencyKey: 'cta-test-1',
    }],
    {
      storage: { getItem: () => null },
      fetchImpl: async (input, init) => {
        calledUrl = String(input);
        body = JSON.parse(String(init?.body ?? '{}'));
        return new Response(JSON.stringify({ accepted: 1 }), { status: 202 });
      },
    },
  );
  assert.equal(ok, true);
  assert.equal(calledUrl, '/platform-api/api/v1/analytics/events');
  const events = (body as { events: Array<{ props: Record<string, unknown> }> }).events;
  assert.equal(events[0].props.cta, 'start');
  assert.equal(events[0].props.transcript, undefined);
});

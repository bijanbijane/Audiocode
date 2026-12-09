import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PlatformApiClient,
  PlatformApiHttpError,
  PlatformApiValidationError,
  parsePlatformApiSuccessBody,
} from './PlatformApiClient';

test('AC-05-006: malformed success shape is rejected (no silent cast)', () => {
  assert.throws(
    () => parsePlatformApiSuccessBody({ foo: 1 }, '/api/v1/auth/login'),
    (err: unknown) => err instanceof PlatformApiValidationError,
  );
});

test('AC-05-006: client rejects malformed login JSON object', async () => {
  const client = new PlatformApiClient({
    fetchImpl: async () =>
      new Response(JSON.stringify({ unexpected: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
  });
  await assert.rejects(() => client.login('a@b.c', 'password'), PlatformApiValidationError);
});

test('AC-05-006: 401 and 5xx remain typed HTTP errors', async () => {
  const client401 = new PlatformApiClient({
    fetchImpl: async () =>
      new Response(JSON.stringify({ error: 'UNAUTHORIZED' }), { status: 401 }),
  });
  await assert.rejects(() => client401.login('a@b.c', 'x'), (e: unknown) => {
    assert.ok(e instanceof PlatformApiHttpError);
    assert.equal(e.status, 401);
    return true;
  });

  const client500 = new PlatformApiClient({
    fetchImpl: async () =>
      new Response(JSON.stringify({ error: 'DOWN' }), { status: 500 }),
  });
  await assert.rejects(() => client500.login('a@b.c', 'x'), (e: unknown) => {
    assert.ok(e instanceof PlatformApiHttpError);
    assert.equal(e.status, 500);
    return true;
  });
});

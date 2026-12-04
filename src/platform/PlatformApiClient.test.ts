import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PlatformApiClient,
  PlatformApiHttpError,
} from './PlatformApiClient';

test('PlatformApiClient sends login to the isolated same-origin prefix', async () => {
  let calledUrl = '';
  let capturedInit: RequestInit | undefined;
  const client = new PlatformApiClient({
    fetchImpl: async (input, init) => {
      calledUrl = String(input);
      capturedInit = init;
      return new Response(JSON.stringify({ userId: 'user-1', accessToken: 'jwt-test' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  const session = await client.login('user@example.com', 'long-password');
  assert.equal(calledUrl, '/platform-api/api/v1/auth/login');
  assert.equal(session.userId, 'user-1');
  assert.equal(session.accessToken, 'jwt-test');
  assert.equal(capturedInit?.credentials, 'same-origin');
  assert.equal(capturedInit?.method, 'POST');
});

test('default fetch implementation is invoked with the global host receiver', async () => {
  const originalFetch = globalThis.fetch;
  let receiver: unknown;
  globalThis.fetch = function (this: typeof globalThis) {
    receiver = this;
    return Promise.resolve(new Response(JSON.stringify({ userId: 'user-1', accessToken: 'jwt-test' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
  } as typeof fetch;

  try {
    await new PlatformApiClient().login('user@example.com', 'password');
    assert.equal(receiver, globalThis);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('public key and model manifest use the isolated prefix and validate the model identifier', async () => {
  const urls: string[] = [];
  const client = new PlatformApiClient({
    fetchImpl: async (input) => {
      urls.push(String(input));
      return new Response(JSON.stringify({ publicKeySpkiBase64: 'key', algorithm: 'Ed25519', keyVersion: 1, keyId: 'test' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  await client.getPublicKeyInfo();
  await client.getSignedModelManifest('model-fa_v1');
  assert.deepEqual(urls, [
    '/platform-api/api/v1/crypto/public-key',
    '/platform-api/api/v1/models/model-fa_v1/manifest',
  ]);

  assert.throws(
    () => client.getSignedModelManifest('../other'),
    /PLATFORM_API_MODEL_ID_INVALID/,
  );
});

test('Platform API base path rejects external and protocol-relative URLs', () => {
  assert.throws(
    () => new PlatformApiClient({ basePath: 'https://attacker.example' }),
    /PLATFORM_API_BASE_PATH_MUST_BE_PLATFORM_PREFIX/,
  );
  assert.throws(
    () => new PlatformApiClient({ basePath: '//attacker.example' }),
    /PLATFORM_API_BASE_PATH_MUST_BE_PLATFORM_PREFIX/,
  );
  assert.throws(
    () => new PlatformApiClient({ basePath: '/platform-api/../api' }),
    /PLATFORM_API_BASE_PATH_MUST_BE_PLATFORM_PREFIX/,
  );
  assert.throws(
    () => new PlatformApiClient({ basePath: '/other-api' }),
    /PLATFORM_API_BASE_PATH_MUST_BE_PLATFORM_PREFIX/,
  );
});

test('model catalogue uses the isolated Platform API prefix', async () => {
  let calledUrl = '';
  const client = new PlatformApiClient({
    fetchImpl: async (input) => {
      calledUrl = String(input);
      return new Response(JSON.stringify({ models: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  const result = await client.getModelCatalog();
  assert.equal(calledUrl, '/platform-api/api/v1/models/catalog');
  assert.deepEqual(result.models, []);
});

test('license issuance sends only a hashed device identity and bearer token, never plan or user override', async () => {
  let capturedUrl = '';
  let capturedInit: RequestInit | undefined;
  const client = new PlatformApiClient({
    fetchImpl: async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(JSON.stringify({ payloadBase64: 'a', signatureBase64: 'b', algorithm: 'Ed25519', keyVersion: 1 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  await client.issueOfflineLicenseLease('valid-jwt', 'A'.repeat(64), 'Editor');
  assert.equal(capturedUrl, '/platform-api/api/v1/license/lease');
  assert.equal(new Headers(capturedInit?.headers).get('authorization'), 'Bearer valid-jwt');
  const body = JSON.parse(String(capturedInit?.body)) as Record<string, unknown>;
  assert.equal(body.deviceFingerprintHash, 'a'.repeat(64));
  assert.equal(body.displayName, 'Editor');
  assert.equal('userId' in body, false);
  assert.equal('plan' in body, false);
  assert.equal('graceDays' in body, false);
});

test('invalid device hash is rejected before a network request', async () => {
  let calls = 0;
  const client = new PlatformApiClient({
    fetchImpl: async () => {
      calls++;
      return new Response('{}', { status: 200 });
    },
  });
  assert.throws(
    () => client.issueOfflineLicenseLease('valid-jwt', 'not-a-sha256'),
    /PLATFORM_API_DEVICE_FINGERPRINT_HASH_INVALID/,
  );
  assert.equal(calls, 0);
});

test('non-2xx responses preserve the Platform API error code and status', async () => {
  const client = new PlatformApiClient({
    fetchImpl: async () => new Response(JSON.stringify({
      error: 'NO_ACTIVE_SUBSCRIPTION',
      messageFa: 'اشتراک فعالی وجود ندارد.',
    }), { status: 403 }),
  });

  await assert.rejects(
    () => client.issueOfflineLicenseLease('valid-jwt', 'f'.repeat(64)),
    (error: unknown) =>
      error instanceof PlatformApiHttpError &&
      error.status === 403 &&
      error.code === 'NO_ACTIVE_SUBSCRIPTION',
  );
});


test('usage telemetry sends only the allowlisted fields to the same-origin Worker', async () => {
  let calledUrl = '';
  let capturedInit: RequestInit | undefined;
  const client = new PlatformApiClient({
    fetchImpl: async (input, init) => {
      calledUrl = String(input);
      capturedInit = init;
      return new Response(JSON.stringify({ eventId: 'evt-1', accepted: true, duplicate: false }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });
  const event = {
    eventType: 'TRANSCRIPTION_COMPLETED',
    idempotencyKey: 'transcription-job-0001',
    quantity: 1,
    durationMs: 12_500,
    appVersion: '1.2.3',
    platform: 'darwin-arm64',
    transcript: 'private transcript',
    audioPath: '/Users/editor/private.wav',
  } as Parameters<PlatformApiClient['recordUsageEvent']>[1];

  const result = await client.recordUsageEvent('session-token', event);
  assert.equal(calledUrl, '/platform-api/api/v1/usage/events');
  assert.equal(result.eventId, 'evt-1');
  assert.equal(new Headers(capturedInit?.headers).get('authorization'), 'Bearer session-token');
  const body = JSON.parse(String(capturedInit?.body)) as Record<string, unknown>;
  assert.deepEqual(Object.keys(body).sort(), [
    'appVersion', 'durationMs', 'eventType', 'idempotencyKey', 'platform', 'quantity',
  ]);
  assert.equal('transcript' in body, false);
  assert.equal('audioPath' in body, false);
});

test('sanitized error reporting excludes messages, stacks, paths and project content', async () => {
  let calledUrl = '';
  let capturedInit: RequestInit | undefined;
  const client = new PlatformApiClient({
    fetchImpl: async (input, init) => {
      calledUrl = String(input);
      capturedInit = init;
      return new Response(JSON.stringify({ reportId: 'err-1', accepted: true }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });
  const report = {
    errorCode: 'AUDIO_RENDER_FAILED',
    component: 'renderer',
    severity: 'ERROR',
    appVersion: '1.2.3',
    platform: 'win32-x64',
    message: 'private user data',
    stack: 'private stack',
    filePath: 'C:/private/project.wav',
    projectName: 'private project',
  } as Parameters<PlatformApiClient['reportSanitizedError']>[1];

  const result = await client.reportSanitizedError('session-token', report);
  assert.equal(calledUrl, '/platform-api/api/v1/errors/report');
  assert.equal(result.reportId, 'err-1');
  assert.equal(new Headers(capturedInit?.headers).get('authorization'), 'Bearer session-token');
  const body = JSON.parse(String(capturedInit?.body)) as Record<string, unknown>;
  assert.deepEqual(Object.keys(body).sort(), ['appVersion', 'component', 'errorCode', 'platform', 'severity']);
  assert.equal('message' in body, false);
  assert.equal('stack' in body, false);
  assert.equal('filePath' in body, false);
  assert.equal('projectName' in body, false);
});

test('telemetry validation rejects invalid event values before network access', async () => {
  let calls = 0;
  const client = new PlatformApiClient({
    fetchImpl: async () => {
      calls++;
      return new Response('{}', { status: 200 });
    },
  });

  assert.throws(() => client.recordUsageEvent('token', {
    eventType: 'AUDIO_UPLOADED',
    idempotencyKey: 'idempotency-001',
    appVersion: '1.0.0',
    platform: 'darwin',
  } as unknown as Parameters<PlatformApiClient['recordUsageEvent']>[1]), /PLATFORM_API_USAGE_EVENT_TYPE_INVALID/);
  assert.throws(() => client.recordUsageEvent('token', {
    eventType: 'APP_LAUNCH',
    idempotencyKey: 'short',
    appVersion: '1.0.0',
    platform: 'darwin',
  }), /PLATFORM_API_IDEMPOTENCY_KEY_INVALID/);
  assert.throws(() => client.reportSanitizedError('token', {
    errorCode: 'render failed',
    component: 'renderer',
    severity: 'ERROR',
    appVersion: '1.0.0',
    platform: 'darwin',
  }), /PLATFORM_API_SANITIZED_ERROR_FIELDS_INVALID/);
  assert.equal(calls, 0);
});


test('usage telemetry applies bounded defaults and rejects malformed client metadata', async () => {
  let capturedBody: Record<string, unknown> | undefined;
  const client = new PlatformApiClient({
    fetchImpl: async (_input, init) => {
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ eventId: 'evt-defaults', accepted: true, duplicate: false }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  await client.recordUsageEvent('token', {
    eventType: 'APP_LAUNCH',
    idempotencyKey: 'app-launch-session-01',
    appVersion: '1.0.0',
    platform: 'linux-x64',
  });
  assert.equal(capturedBody?.quantity, 1);
  assert.equal(capturedBody?.durationMs, null);

  let calls = 0;
  const rejectingClient = new PlatformApiClient({
    fetchImpl: async () => {
      calls++;
      return new Response('{}', { status: 200 });
    },
  });
  assert.throws(() => rejectingClient.recordUsageEvent('token', {
    eventType: 'APP_LAUNCH',
    idempotencyKey: 'app-launch-session-02',
    appVersion: '1.0.0/../../private',
    platform: 'linux-x64',
  }), /PLATFORM_API_USAGE_CLIENT_METADATA_INVALID/);
  assert.throws(() => rejectingClient.recordUsageEvent('token', {
    eventType: 'APP_LAUNCH',
    idempotencyKey: 'app-launch-session-03',
    quantity: 1001,
    appVersion: '1.0.0',
    platform: 'linux-x64',
  }), /PLATFORM_API_USAGE_QUANTITY_INVALID/);
  assert.equal(calls, 0);
});

test('current account lookup uses the authenticated same-origin API route', async () => {
  let calledUrl = '';
  let capturedInit: RequestInit | undefined;
  const client = new PlatformApiClient({
    fetchImpl: async (input, init) => {
      calledUrl = String(input);
      capturedInit = init;
      return new Response(JSON.stringify({
        userId: 'usr-1',
        email: 'user@example.com',
        status: 'ACTIVE',
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });
  const account = await client.getCurrentAccount('valid-token');
  assert.equal(calledUrl, '/platform-api/api/v1/auth/me');
  assert.equal(new Headers(capturedInit?.headers).get('authorization'), 'Bearer valid-token');
  assert.deepEqual(account, { userId: 'usr-1', email: 'user@example.com', status: 'ACTIVE' });
});

test('unauthorized API responses notify the session owner without logging credentials', async () => {
  let unauthorizedCalls = 0;
  const client = new PlatformApiClient({
    onUnauthorized: () => { unauthorizedCalls++; },
    fetchImpl: async () => new Response(JSON.stringify({ error: 'INVALID_BEARER_TOKEN' }), { status: 401 }),
  });
  await assert.rejects(() => client.getCurrentAccount('expired-token'), (error: unknown) =>
    error instanceof PlatformApiHttpError && error.status === 401 && error.code === 'INVALID_BEARER_TOKEN');
  assert.equal(unauthorizedCalls, 1);
});

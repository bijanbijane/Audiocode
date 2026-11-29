import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  bootstrapBackendServer,
  ProductionFastifyRequestLike,
  ProductionPgPoolLike,
  ProductionServerAppLike,
  SlidingWindowRateLimiter,
} from './server';
import { FastifyReplyLike } from './PlatformBackendServices';

describe('Section 106: Production Backend Server Bootstrap (Rate Limiter, JWT Hook, Health Probes)', () => {
  it('enforces sliding-window rate limits, validates Bearer EdDSA JWT on /api/v1/license/*, and serves /healthz + /readyz', async () => {
    const limiter = new SlidingWindowRateLimiter();
    assert.equal(limiter.isAllowed('127.0.0.1:auth', 2, 60_000), true);
    assert.equal(limiter.isAllowed('127.0.0.1:auth', 2, 60_000), true);
    assert.equal(limiter.isAllowed('127.0.0.1:auth', 2, 60_000), false);

    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

    const hooks: {
      onRequest: ((req: ProductionFastifyRequestLike, reply: FastifyReplyLike) => Promise<unknown>)[];
      preHandler: ((req: ProductionFastifyRequestLike, reply: FastifyReplyLike) => Promise<unknown>)[];
    } = { onRequest: [], preHandler: [] };
    const getRoutes = new Map<string, (req: any, reply: FastifyReplyLike) => Promise<unknown>>();

    let poolEnded = false;
    let accountStatus = 'ACTIVE';
    let failAccountLookup = false;
    const mockPool: ProductionPgPoolLike = {
      async query<TRow>(sql: string, params?: unknown[]) {
        if (sql.includes('FROM users WHERE id = $1')) {
          if (failAccountLookup) throw new Error('DATABASE_UNAVAILABLE');
          return {
            rows: [{ id: String(params?.[0] ?? ''), status: accountStatus } as unknown as TRow],
            rowCount: 1,
          };
        }
        return { rows: [{ '?column?': 1 } as unknown as TRow], rowCount: 1 };
      },
      async end() {
        poolEnded = true;
      },
    };

    const mockFastify: ProductionServerAppLike = {
      addHook(name, fn) {
        hooks[name].push(fn);
      },
      get(url, handler) {
        getRoutes.set(url, handler);
      },
      post() {},
      async listen() {},
      async close() {},
      log: { info() {} },
    };

    const boot = await bootstrapBackendServer({
      pgPool: mockPool,
      fastifyApp: mockFastify,
      env: {
        DATABASE_URL: 'postgres://localhost:5432/paudio',
        ED25519_PRIVATE_KEY_PEM: privatePem,
        ED25519_PUBLIC_KEY_PEM: publicPem,
        PAYMENT_WEBHOOK_HMAC_SECRET: 'hmac_secret_106',
      },
    });

    const makeReply = () => {
      let statusCode = 200;
      let payload: any = null;
      const reply: FastifyReplyLike = {
        status(c) {
          statusCode = c;
          return reply;
        },
        header() {
          return reply;
        },
        send(p) {
          payload = p;
          return p;
        },
      };
      return { reply, getStatus: () => statusCode, getPayload: () => payload };
    };

    // Verify /readyz probe
    const readyRep = makeReply();
    await getRoutes.get('/readyz')!({ params: {}, headers: {} }, readyRep.reply);
    assert.equal(readyRep.getStatus(), 200);
    assert.equal(readyRep.getPayload().status, 'ready');

    // Verify preHandler blocks unauthenticated requests on all three protected license routes (including query strings)
    for (const protectedUrl of [
      '/api/v1/license/lease',
      '/api/v1/license/lease?source=app',
      '/api/v1/license/enforce-device-seat',
      '/api/v1/license/sync-state',
      '/api/v1/license/sync-state?v=1',
    ]) {
      const unauthRep = makeReply();
      await hooks.preHandler[0](
        { ip: '10.0.0.1', url: protectedUrl, headers: {} },
        unauthRep.reply,
      );
      assert.equal(unauthRep.getStatus(), 401, `Expected 401 on ${protectedUrl}`);
    }

    // Verify preHandler accepts valid EdDSA JWT on all protected license routes and attaches authenticatedUserId
    const validJwt = boot.authAndPayment.issueEdDsaJwt({
      sub: 'usr_prod_1',
      email: 'prod@studio.ir',
    });
    for (const protectedUrl of [
      '/api/v1/license/lease',
      '/api/v1/license/enforce-device-seat',
      '/api/v1/license/sync-state?v=1',
    ]) {
      const authReq: ProductionFastifyRequestLike = {
        ip: '10.0.0.1',
        url: protectedUrl,
        headers: { authorization: `Bearer ${validJwt}` },
      };
      const authRep = makeReply();
      await hooks.preHandler[0](authReq, authRep.reply);
      assert.equal(authReq.authenticatedUserId, 'usr_prod_1');
    }

    // Account suspension takes effect immediately even while the signed JWT is still valid.
    accountStatus = 'SUSPENDED';
    const suspendedReq: ProductionFastifyRequestLike = {
      ip: '10.0.0.1',
      url: '/api/v1/license/lease',
      headers: { authorization: `Bearer ${validJwt}` },
    };
    const suspendedRep = makeReply();
    await hooks.preHandler[0](suspendedReq, suspendedRep.reply);
    assert.equal(suspendedRep.getStatus(), 401);
    assert.deepEqual(suspendedRep.getPayload(), { error: 'ACCOUNT_INACTIVE' });
    assert.equal(suspendedReq.authenticatedUserId, undefined);

    // Database lookup failures must fail closed, not silently authenticate or mask as bad credentials.
    accountStatus = 'ACTIVE';
    failAccountLookup = true;
    const unavailableReq: ProductionFastifyRequestLike = {
      ip: '10.0.0.1',
      url: '/api/v1/license/lease',
      headers: { authorization: `Bearer ${validJwt}` },
    };
    const unavailableRep = makeReply();
    await hooks.preHandler[0](unavailableReq, unavailableRep.reply);
    assert.equal(unavailableRep.getStatus(), 503);
    assert.deepEqual(unavailableRep.getPayload(), { error: 'AUTHENTICATION_UNAVAILABLE' });
    assert.equal(unavailableReq.authenticatedUserId, undefined);

    await boot.shutdown('SIGTERM');
    assert.equal(poolEnded, true);
  });
});


describe('Platform API signing key startup guard', () => {
  it('fails closed when the configured Ed25519 public key does not match the private signer', async () => {
    const signer = crypto.generateKeyPairSync('ed25519');
    const unrelated = crypto.generateKeyPairSync('ed25519');
    const privatePem = signer.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const mismatchedPublicPem = unrelated.publicKey.export({ type: 'spki', format: 'pem' }).toString();

    const mockPool: ProductionPgPoolLike = {
      async query<TRow>() {
        return { rows: [] as TRow[], rowCount: 0 };
      },
      async end() {},
    };
    const mockFastify = {} as unknown as ProductionServerAppLike;

    await assert.rejects(
      () =>
        bootstrapBackendServer({
          pgPool: mockPool,
          fastifyApp: mockFastify,
          env: {
            DATABASE_URL: 'postgres://localhost:5432/paudio',
            ED25519_PRIVATE_KEY_PEM: privatePem,
            ED25519_PUBLIC_KEY_PEM: mismatchedPublicPem,
            PAYMENT_WEBHOOK_HMAC_SECRET: 'hmac_secret_test_32_chars_minimum',
          },
        }),
      /BACKEND_ED25519_KEYPAIR_MISMATCH/,
    );
  });
});

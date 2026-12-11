/**
 * AUD-10 remediation — red-first behavioral + source-contract tests for AC-10-001..011.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import http from 'node:http';
import { AudioApiSecurityGuard } from '../AudioApiSecurityGuard';
import {
  createHamtaBenchmarkHttpRouter,
  HamtaWorkspaceRegistry,
} from '../../hamta/HamtaWorkspaceRegistry';
import {
  buildAggregateContinuousLearningStatus,
  assertNoSensitiveStatusFields,
} from '../Aud10ContinuousLearningStatus';
import {
  evaluateExplicitConsent,
  resolveConsentFlag,
  CONSENT_POLICY_VERSION,
  buildVersionedGrant,
} from '../Aud10ConsentPolicy';
import { resolveTrustedTenant, TrustedTenantError } from '../Aud10TrustedTenant';
import {
  buildJwtClaims,
  assertJwtIssAud,
  assertJwtTimeWindow,
  JwtRevocationRegistry,
  JwtPolicyError,
  requireIssAudConfig,
} from '../Aud10JwtPolicy';
import {
  verifyWebhookHmacRawBody,
  hmacDivergesForReserializedObject,
  runAtomicPaymentWebhook,
} from '../Aud10PaymentWebhookPolicy';
import {
  minimizeUsagePayload,
  shouldSendProductAnalytics,
  MemoryUsageOptOutStore,
  isUsageEventExpired,
} from '../UsageMinimization';
import {
  filterProjectsForAccount,
  assertProjectOwnedByAccount,
  stampOwnerAccountId,
  LOCAL_ACCOUNT_SCOPE_MODE,
} from '../LocalAccountNamespace';
import { AccountLifecycleService } from '../Aud10AccountLifecycle';
import {
  AUDIOCODE_CSP_ENFORCE,
  assertCspIsEnforceNotReportOnly,
  ACTIVE_HTML_TOPOLOGIES,
} from '../Aud10CspPolicy';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');

function readRepo(...parts: string[]): string {
  return fs.readFileSync(path.join(REPO_ROOT, ...parts), 'utf8');
}

async function rawRequest(port: number, method: string, urlPath: string, headers: Record<string, string> = {}, body?: string) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, method, path: urlPath, headers: { Host: '127.0.0.1', ...headers } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }),
        );
      },
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function freshNonce(): Record<string, string> {
  return {
    'X-Request-Nonce': `n_${crypto.randomBytes(12).toString('hex')}`,
    'X-Request-Timestamp': String(Date.now()),
  };
}

// ─── AC-10-001 HAMTA AuthN/AuthZ ─────────────────────────────────────────────

test('AC-10-001 red/green: unauthenticated HAMTA matrix is denied', async () => {
  const events: Array<Record<string, unknown>> = [];
  const guard = new AudioApiSecurityGuard({
    mode: 'local',
    allowSameOriginProxyHost: false,
    onSecurityEvent: (e) => {
      events.push(e as unknown as Record<string, unknown>);
    },
  });
  const registry = new HamtaWorkspaceRegistry({
    workspaceRoot: path.join(REPO_ROOT, 'tmp-aud10-hamta-test'),
  });
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use(
    '/api/v1/benchmark/hamta',
    guard.middleware({
      requireAuth: true,
      requireReplayProtection: true,
      requiredScope: 'asr-core:admin',
      rateLimitBucket: 'hamta-mutation',
      rateLimitMax: 20,
    }),
    createHamtaBenchmarkHttpRouter(registry, {
      onAudit: (evt) => events.push(evt),
    }),
  );
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  const origin = `http://127.0.0.1:${port}`;

  for (const [method, p] of [
    ['GET', '/api/v1/benchmark/hamta/inventory'],
    ['POST', '/api/v1/benchmark/hamta/samples/upload'],
    ['PATCH', '/api/v1/benchmark/hamta/samples/x'],
    ['PUT', '/api/v1/benchmark/hamta/annotations/x'],
    ['DELETE', '/api/v1/benchmark/hamta/samples/x'],
  ] as const) {
    const res = await rawRequest(
      port,
      method,
      p,
      { ...freshNonce(), 'Content-Type': 'application/json', Origin: origin },
      method === 'GET' ? undefined : '{}',
    );
    assert.ok(res.status === 401 || res.status === 403, `${method} ${p} => ${res.status}`);
  }

  const issued = guard.issueLocalSession('owner-a');

  // Path traversal sample id
  const trav = await rawRequest(
    port,
    'GET',
    '/api/v1/benchmark/hamta/audio/..%2F..%2Fetc%2Fpasswd',
    { Authorization: `Bearer ${issued.token}`, ...freshNonce(), Origin: origin },
  );
  assert.ok(trav.status === 400 || trav.status === 401 || trav.status === 403 || trav.status === 404);

  // Mutation produces audit event when authenticated
  const upload = await rawRequest(
    port,
    'POST',
    '/api/v1/benchmark/hamta/samples/upload',
    {
      Authorization: `Bearer ${issued.token}`,
      ...freshNonce(),
      Origin: origin,
      'Content-Type': 'application/json',
    },
    JSON.stringify({ wavBase64: Buffer.from('RIFF').toString('base64'), filename: 't.wav' }),
  );
  assert.ok(upload.status === 201 || upload.status === 400);
  if (upload.status === 201) {
    assert.ok(events.some((e) => e.action === 'HAMTA_SAMPLE_UPLOAD'));
  }

  server.close();
});

test('AC-10-001 source: HAMTA mount must use AudioApiSecurityGuard middleware', () => {
  const serverSrc = readRepo('server.ts');
  assert.match(serverSrc, /benchmark\/hamta[\s\S]{0,400}audioApiSecurityGuard\.middleware|audioApiSecurityGuard\.middleware\([\s\S]{0,400}benchmark\/hamta/);
  assert.doesNotMatch(
    serverSrc,
    /app\.use\(\s*['"]\/api\/v1\/benchmark\/hamta['"]\s*,\s*createHamtaBenchmarkHttpRouter/,
  );
});

// ─── AC-10-002 status leak ───────────────────────────────────────────────────

test('AC-10-002 aggregate status never includes raw feedback fields', () => {
  const status = buildAggregateContinuousLearningStatus({
    feedbackRecords: [
      {
        tenantId: 'tenant:a',
        eligibilityState: 'TRAINING_APPROVED',
        feedbackType: 'USER_CORRECTION',
        asrHypothesisRaw: 'secret hypothesis',
        userCorrectionText: 'secret correction',
        audioSha256: 'abc',
        speakerId: 'spk',
        utteranceId: 'utt',
        userId: 'u1',
      },
      {
        tenantId: 'tenant:b',
        eligibilityState: 'BLOCKED',
        feedbackType: 'QUALITY_RATING',
      },
    ],
    activeLearningQueueCount: 2,
    canaryState: {
      championModelId: 'c',
      challengerModelId: 'ch',
      stagePercent: 5,
      mode: 'CANARY',
    },
    trustedTenantId: 'tenant:a',
  });
  assert.equal(status.feedbackCount, 1);
  assertNoSensitiveStatusFields(status);
  assert.equal(status.eligibilityCounts.TRAINING_APPROVED, 1);
});

test('AC-10-002 source: continuous-learning/status must be guarded and not return recentFeedback', () => {
  const serverSrc = readRepo('server.ts');
  assert.match(serverSrc, /continuous-learning\/status/);
  assert.doesNotMatch(serverSrc, /recentFeedback:\s*GLOBAL_CONTINUOUS_LEARNING_HUB\.feedbackRecords/);
  assert.match(serverSrc, /buildAggregateContinuousLearningStatus|CONTINUOUS_LEARNING_AGGREGATE/);
});

// ─── AC-10-003 tenant from body ──────────────────────────────────────────────

test('AC-10-003 forged tenantId rejected; trusted tenant used', () => {
  assert.throws(
    () =>
      resolveTrustedTenant({
        auth: { ownerId: 'owner-1', tenantId: 'tenant:owner-1' },
        bodyTenantId: 'tenant:attacker',
      }),
    (err: unknown) => err instanceof TrustedTenantError && err.code === 'TENANT_FORGERY',
  );
  assert.throws(
    () =>
      resolveTrustedTenant({
        auth: { ownerId: 'owner-1', membershipActive: false },
      }),
    (err: unknown) => err instanceof TrustedTenantError && err.code === 'MEMBERSHIP_REVOKED',
  );
  const ok = resolveTrustedTenant({
    auth: { ownerId: 'owner-1' },
  });
  assert.equal(ok.tenantId, 'tenant:owner-1');
  assert.equal(ok.ownerId, 'owner-1');
});

test('AC-10-003 source: feedback handler must not use body.tenantId as SoT', () => {
  const serverSrc = readRepo('server.ts');
  assert.doesNotMatch(serverSrc, /tenantId:\s*body\.tenantId\s*\?\?/);
  assert.match(serverSrc, /resolveTrustedTenant/);
});

// ─── AC-10-004 consent default deny ──────────────────────────────────────────

test('AC-10-004 consent default-deny matrix', () => {
  assert.equal(resolveConsentFlag(undefined), false);
  assert.equal(resolveConsentFlag(null), false);
  assert.equal(resolveConsentFlag('yes'), false);
  assert.equal(resolveConsentFlag(false), false);
  assert.equal(resolveConsentFlag(true), true);

  assert.equal(evaluateExplicitConsent({ value: true, purpose: 'audio_retention' }).allowed, false);
  assert.equal(evaluateExplicitConsent({ value: undefined, purpose: 'audio_retention' }).reason, 'DEFAULT_DENY');
  const grant = buildVersionedGrant({ purpose: 'audio_retention', granted: true });
  assert.ok(grant);
  assert.equal(
    evaluateExplicitConsent({ value: true, purpose: 'audio_retention', grant }).allowed,
    true,
  );
  assert.equal(
    evaluateExplicitConsent({
      value: true,
      purpose: 'audio_retention',
      grant: { ...grant!, version: CONSENT_POLICY_VERSION + 1 },
    }).reason,
    'STALE_VERSION',
  );
  assert.equal(
    evaluateExplicitConsent({ value: true, purpose: 'audio_retention', grant, revoked: true }).reason,
    'REVOKED',
  );
  assert.equal(
    evaluateExplicitConsent({
      value: true,
      purpose: 'model_training',
      grant: { ...grant!, purpose: 'audio_retention' },
    }).reason,
    'PURPOSE_MISMATCH',
  );
});

test('AC-10-004 source: no audioRetentionConsent ?? true; Research Lab not hard-true', () => {
  const serverSrc = readRepo('server.ts');
  const modalSrc = readRepo('src/components/AsrResearchLabModal.tsx');
  assert.doesNotMatch(serverSrc, /audioRetentionConsent\s*\?\?\s*true/);
  assert.doesNotMatch(serverSrc, /trainingConsent\s*\?\?\s*true/);
  assert.doesNotMatch(modalSrc, /audioRetentionConsent:\s*true/);
});

// ─── AC-10-005 Path A consumer disable ───────────────────────────────────────

test('AC-10-005 Path A: consumer transcription route disabled in server.ts', () => {
  const serverSrc = readRepo('server.ts');
  assert.match(serverSrc, /AUDIOCODE_CONSUMER_TRANSCRIPTIONS_DISABLED|CONSUMER_SERVER_ASR_DISABLED/);
  assert.match(serverSrc, /app\.(post|all)\(\s*['"]\/v1\/audio\/transcriptions['"]/);
  // Must not call platformGateway.createTranscription from that route anymore
  const routeIdx = serverSrc.indexOf("/v1/audio/transcriptions'");
  assert.ok(routeIdx > 0);
  const slice = serverSrc.slice(routeIdx, routeIdx + 800);
  assert.doesNotMatch(slice, /platformGateway\.createTranscription/);
});

// ─── AC-10-007 JWT iss/aud + revocation ──────────────────────────────────────

test('AC-10-007 JWT iss/aud/revocation policy', () => {
  const cfg = requireIssAudConfig({ issuer: 'aud10-test-iss', audience: 'aud10-test-aud' });
  const claims = buildJwtClaims({
    sub: 'u1',
    email: 'u1@example.com',
    issuer: cfg.issuer,
    audience: cfg.audience,
    ttlSeconds: 3600,
  });
  assertJwtIssAud(claims, cfg);
  assertJwtTimeWindow(claims);
  assert.throws(() => assertJwtIssAud({ ...claims, iss: 'other' }, cfg), JwtPolicyError);
  assert.throws(() => assertJwtIssAud({ ...claims, aud: 'other' }, cfg), JwtPolicyError);
  assert.throws(() => assertJwtIssAud({ ...claims, iss: undefined }, cfg), JwtPolicyError);

  const registry = new JwtRevocationRegistry();
  assert.equal(registry.isRevoked(claims), false);
  registry.revokeJti(claims.jti, claims.exp);
  assert.equal(registry.isRevoked(claims), true);
});

test('AC-10-007 source: backend JWT issue/verify require iss+aud; logout revoke exists', () => {
  const backend = readRepo('backend/src/BackendAuthAndPaymentService.ts');
  const cf = readRepo('cloudflare/backend/src/index.ts');
  assert.match(backend, /iss:/);
  assert.match(backend, /aud:/);
  assert.match(backend, /logout|revoke/i);
  assert.match(cf, /iss/);
  assert.match(cf, /aud/);
  assert.match(cf, /logout|revoke/i);
});

// ─── AC-10-008 payment raw HMAC + transaction ────────────────────────────────

test('AC-10-008 raw HMAC + atomic rollback', async () => {
  const secret = crypto.randomBytes(32).toString('hex');
  const raw = '{"gatewayName":"ZARINPAL","status":"PAID"}';
  const sig = crypto.createHmac('sha256', secret).update(raw, 'utf8').digest('hex');
  assert.equal(verifyWebhookHmacRawBody({ rawBody: raw, providedHex: sig, secret }), true);
  assert.equal(verifyWebhookHmacRawBody({ rawBody: raw + ' ', providedHex: sig, secret }), false);
  assert.equal(
    hmacDivergesForReserializedObject({
      rawBody: '{ "a": 1, "b": 2 }',
      parsedObject: { b: 2, a: 1 },
      secret,
    }),
    true,
  );

  let committed = false;
  let rolled = false;
  let paymentInserted = false;
  let subInserted = false;
  await assert.rejects(async () => {
    await runAtomicPaymentWebhook({
      mode: 'PAID',
      begin: async () => {},
      commit: async () => {
        committed = true;
      },
      rollback: async () => {
        rolled = true;
      },
      mutations: {
        async insertPayment() {
          paymentInserted = true;
          return { inserted: true, transactionId: 'tx1' };
        },
        async upsertSubscription() {
          subInserted = true;
          throw new Error('DB_FAIL_AFTER_PAYMENT');
        },
        async revokeLeases() {},
      },
    });
  });
  assert.equal(paymentInserted, true);
  assert.equal(subInserted, true);
  assert.equal(rolled, true);
  assert.equal(committed, false);
});

test('AC-10-008 source: webhook uses rawBody not JSON.stringify(request.body)', () => {
  const backend = readRepo('backend/src/BackendAuthAndPaymentService.ts');
  assert.doesNotMatch(backend, /JSON\.stringify\(request\.body\)/);
  assert.match(backend, /rawBody/);
  assert.match(backend, /BEGIN|runAtomicPaymentWebhook|withPinnedPostgresTransaction|COMMIT/);
});

// ─── AC-10-006 Path A local account ──────────────────────────────────────────

test('AC-10-006 Path A ownerAccountId namespace + ADR', () => {
  assert.equal(LOCAL_ACCOUNT_SCOPE_MODE, 'BROWSER_PROFILE_ORIGIN_SCOPE');
  const adr = readRepo('docs/architecture/ADR-LOCAL-ACCOUNT-SCOPE.md');
  assert.match(adr, /Path A/);
  assert.match(adr, /ownerAccountId/);
  assert.doesNotMatch(adr, /independent password-isolated local database promised/);

  const stamped = stampOwnerAccountId({ id: 'p1', name: 'n' }, 'acct-1');
  assert.equal(stamped.ownerAccountId, 'acct-1');
  const visible = filterProjectsForAccount(
    [
      { id: 'p1', ownerAccountId: 'acct-1' },
      { id: 'p2', ownerAccountId: 'acct-2' },
      { id: 'p3', ownerAccountId: null },
    ],
    'acct-1',
  );
  assert.deepEqual(
    visible.map((p) => p.id),
    ['p1'],
  );
  assert.throws(() => assertProjectOwnedByAccount({ id: 'p2', ownerAccountId: 'acct-2' }, 'acct-1'));
});

test('AC-10-006 source: PersistedProjectSummary includes ownerAccountId', () => {
  const logic = readRepo('src/projects/projectLibraryLogic.ts');
  assert.match(logic, /ownerAccountId/);
});

// ─── AC-10-009 CSP ───────────────────────────────────────────────────────────

test('AC-10-009 CSP enforce on active topologies', () => {
  assertCspIsEnforceNotReportOnly(AUDIOCODE_CSP_ENFORCE);
  assert.ok(ACTIVE_HTML_TOPOLOGIES.includes('cloudflare/frontend'));
  const cf = readRepo('cloudflare/frontend/src/index.ts');
  const nginxWeb = readRepo('deploy/web/nginx.conf');
  const nginxSec = readRepo('deploy/nginx/security-headers.conf');
  assert.match(cf, /Content-Security-Policy/);
  assert.match(nginxWeb, /Content-Security-Policy/);
  assert.match(nginxSec, /Content-Security-Policy/);
  assert.doesNotMatch(cf, /Content-Security-Policy-Report-Only/);
});

// ─── AC-10-010 account lifecycle ─────────────────────────────────────────────

test('AC-10-010 verify / reset / MFA step-up', () => {
  const svc = new AccountLifecycleService({ tokenTtlSeconds: 60, rateLimitMax: 3 });
  const issued = svc.issueToken({ userId: 'u1', purpose: 'EMAIL_VERIFY', emailExists: true });
  assert.equal(issued.accepted, true);
  assert.ok(issued.plaintextToken);
  const replay1 = svc.consumeToken({ userId: 'u1', purpose: 'EMAIL_VERIFY', plaintextToken: issued.plaintextToken! });
  assert.equal(replay1.ok, true);
  const replay2 = svc.consumeToken({ userId: 'u1', purpose: 'EMAIL_VERIFY', plaintextToken: issued.plaintextToken! });
  assert.equal(replay2.ok, false);
  assert.equal(replay2.code, 'TOKEN_REPLAY');

  const reset = svc.issueToken({ userId: 'u1', purpose: 'PASSWORD_RESET', emailExists: true });
  assert.ok(reset.plaintextToken);
  // enumeration-safe missing email
  const missing = svc.issueToken({ userId: 'missing', purpose: 'PASSWORD_RESET', emailExists: false });
  assert.equal(missing.accepted, true);
  assert.equal(missing.plaintextToken, undefined);

  const mfaSeed = crypto.randomBytes(16).toString('hex');
  svc.enableMfa('u1', mfaSeed);
  const challenge = 'chal-1';
  const proof = svc.hashToken(`${mfaSeed}:${challenge}`);
  assert.equal(svc.verifyMfaStepUp({ userId: 'u1', seedPlaintext: mfaSeed, challenge, proof }), true);
  assert.equal(
    svc.assertProtectedCommercialOp({ userId: 'u1', verificationRequired: true, mfaRequired: true }).ok,
    true,
  );
  assert.equal(
    svc.assertProtectedCommercialOp({ userId: 'u2', verificationRequired: true, mfaRequired: false }).code,
    'EMAIL_VERIFICATION_REQUIRED',
  );

  // rate limit
  svc.issueToken({ userId: 'rl', purpose: 'EMAIL_VERIFY', emailExists: true });
  svc.issueToken({ userId: 'rl', purpose: 'EMAIL_VERIFY', emailExists: true });
  svc.issueToken({ userId: 'rl', purpose: 'EMAIL_VERIFY', emailExists: true });
  const limited = svc.issueToken({ userId: 'rl', purpose: 'EMAIL_VERIFY', emailExists: true });
  assert.equal(limited.rateLimited, true);
});

test('AC-10-010 source: verify-email / password-reset / mfa routes registered', () => {
  const backend = readRepo('backend/src/BackendAuthAndPaymentService.ts');
  assert.match(backend, /verify-email/);
  assert.match(backend, /password-reset/);
  assert.match(backend, /mfa|step-up|step_up/i);
});

// ─── AC-10-011 usage minimization ────────────────────────────────────────────

test('AC-10-011 minimize + opt-out persistence', () => {
  const store = new MemoryUsageOptOutStore();
  assert.equal(shouldSendProductAnalytics({ optOutStore: store, analyticsConsentGranted: true }), true);
  store.set(true);
  assert.equal(shouldSendProductAnalytics({ optOutStore: store, analyticsConsentGranted: true }), false);

  assert.equal(
    minimizeUsagePayload({
      event_type: 'APP_LAUNCH',
      quantity: 1,
      app_version: '1.0.0',
      platform: 'web',
      idempotency_key: 'k1',
      projectId: 'p1',
    }),
    null,
  );
  const ok = minimizeUsagePayload({
    event_type: 'TRANSCRIPTION_COMPLETED',
    quantity: 1,
    duration_ms: 1200,
    app_version: '1.0.0',
    platform: 'web',
    idempotency_key: 'k2',
  });
  assert.ok(ok);
  assert.equal(ok.event_type, 'TRANSCRIPTION_COMPLETED');
  assert.ok(isUsageEventExpired(new Date(Date.now() - 100 * 86400000).toISOString()));
});

test('AC-10-011 source docs + module wired', () => {
  assert.match(readRepo('docs/architecture/USAGE-MINIMIZATION.md'), /90 days/);
  assert.match(readRepo('src/security/UsageMinimization.ts'), /USAGE_SENSITIVE_DENYLIST/);
});

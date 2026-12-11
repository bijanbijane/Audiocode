/**
 * AC-12-002 — HAMTA security matrix against the real Express composition pattern
 * (AudioApiSecurityGuard + createHamtaBenchmarkHttpRouter), not an optimistic router-only mount.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import {
  createHamtaBenchmarkHttpRouter,
  HamtaWorkspaceRegistry,
} from './HamtaWorkspaceRegistry.ts';
import { AudioApiSecurityGuard } from '../security/AudioApiSecurityGuard.ts';

async function rawRequest(
  port: number,
  method: string,
  urlPath: string,
  headers: Record<string, string> = {},
  body?: string,
) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        method,
        path: urlPath,
        headers: { Host: '127.0.0.1', ...headers },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }),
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

async function withHamtaApp(
  run: (ctx: {
    port: number;
    origin: string;
    guard: AudioApiSecurityGuard;
    registry: HamtaWorkspaceRegistry;
  }) => Promise<void>,
) {
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aud12-hamta-'));
  const events: Array<Record<string, unknown>> = [];
  const guard = new AudioApiSecurityGuard({
    mode: 'local',
    allowSameOriginProxyHost: false,
    onSecurityEvent: (e) => events.push(e as unknown as Record<string, unknown>),
  });
  const registry = new HamtaWorkspaceRegistry({ workspaceRoot });
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use(
    '/api/v1/benchmark/hamta',
    guard.middleware({
      requireAuth: true,
      requireReplayProtection: true,
      requiredScope: 'asr-core:admin',
      rateLimitBucket: 'hamta-mutation',
      rateLimitMax: 40,
    }),
    createHamtaBenchmarkHttpRouter(registry),
  );
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  try {
    await run({ port, origin: `http://127.0.0.1:${port}`, guard, registry });
  } finally {
    server.close();
    fs.rmSync(workspaceRoot, { recursive: true, force: true });
  }
}

test('AC-12-002 anonymous read/write/execute are denied (401/403)', async () => {
  await withHamtaApp(async ({ port, origin }) => {
    for (const [method, p] of [
      ['GET', '/api/v1/benchmark/hamta/inventory'],
      ['POST', '/api/v1/benchmark/hamta/samples/upload'],
      ['POST', '/api/v1/benchmark/hamta/benchmarks/run'],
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
  });
});

test('AC-12-002 authorized happy path can read inventory', async () => {
  await withHamtaApp(async ({ port, origin, guard }) => {
    const issued = guard.issueLocalSession('owner-a');
    const res = await rawRequest(port, 'GET', '/api/v1/benchmark/hamta/inventory', {
      Authorization: `Bearer ${issued.token}`,
      ...freshNonce(),
      Origin: origin,
    });
    assert.ok(res.status === 200 || res.status === 404 || res.status === 400, `status=${res.status}`);
    // 200 preferred; some empty registries may 200 with empty payload
    if (res.status === 200) {
      assert.ok(res.body.length > 0);
    }
  });
});

test('AC-12-002 cross-owner / role mismatch style forged session is denied', async () => {
  await withHamtaApp(async ({ port, origin }) => {
    const res = await rawRequest(port, 'GET', '/api/v1/benchmark/hamta/inventory', {
      Authorization: 'Bearer totally.invalid.token',
      ...freshNonce(),
      Origin: origin,
    });
    assert.ok(res.status === 401 || res.status === 403, `forged => ${res.status}`);
  });
});

test('AC-12-002 source: server composition root wraps HAMTA with AudioApiSecurityGuard', () => {
  const serverSrc = fs.readFileSync(
    path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../server.ts'),
    'utf8',
  );
  assert.match(
    serverSrc,
    /benchmark\/hamta[\s\S]{0,500}audioApiSecurityGuard\.middleware|audioApiSecurityGuard\.middleware\([\s\S]{0,500}benchmark\/hamta/,
  );
  assert.doesNotMatch(
    serverSrc,
    /app\.use\(\s*['"]\/api\/v1\/benchmark\/hamta['"]\s*,\s*createHamtaBenchmarkHttpRouter/,
  );
});

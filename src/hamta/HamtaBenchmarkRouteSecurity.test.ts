import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  bindAnnotationActorsFromPrincipal,
  principalMayAccessHamtaBenchmark,
} from './HamtaBenchmarkRouteSecurity.ts';
import {
  HamtaWorkspaceRegistry,
  createHamtaBenchmarkHttpRouter,
} from './HamtaWorkspaceRegistry.ts';

test('AC-03-001: HAMTA benchmark routes reject missing and under-scoped principals', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hamta-sec-'));
  const registry = new HamtaWorkspaceRegistry({ workspaceRoot: process.cwd(), corpusDir: tmpRoot });
  const app = express();
  app.use(express.json());
  app.use('/api/v1/benchmark/hamta', createHamtaBenchmarkHttpRouter(registry));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const base = `http://127.0.0.1:${addr.port}/api/v1/benchmark/hamta`;
    const anon = await fetch(`${base}/inventory`);
    assert.equal(anon.status, 401);

    const limited = express();
    limited.use(express.json());
    limited.use('/api/v1/benchmark/hamta', (req, res, next) => {
      res.locals.avapardazAuth = {
        mode: 'local',
        ownerId: 'local:narrow',
        subject: 'narrow',
        sessionId: 'sess_narrow',
        scopes: ['shahab:transcribe'],
        expiresAtMs: Date.now() + 60_000,
      };
      next();
    }, createHamtaBenchmarkHttpRouter(registry));
    const server2 = http.createServer(limited);
    await new Promise<void>((resolve) => server2.listen(0, '127.0.0.1', resolve));
    try {
      const addr2 = server2.address();
      assert.ok(addr2 && typeof addr2 !== 'string');
      const res = await fetch(`http://127.0.0.1:${addr2.port}/api/v1/benchmark/hamta/inventory`);
      assert.equal(res.status, 403);
    } finally {
      server2.close();
    }
    assert.equal(principalMayAccessHamtaBenchmark({
      ownerId: 'local:ok',
      subject: 'ok',
      scopes: ['hamta:benchmark'],
    }), true);
  } finally {
    server.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('AC-03-002: annotation actors come from principal, not body', () => {
  const bound = bindAnnotationActorsFromPrincipal(
    {
      sampleId: 's1',
      primaryAnnotatorId: 'forged',
      reviewerId: 'forged-reviewer',
      reviewState: 'APPROVED_GOLD',
    },
    { ownerId: 'local:real', subject: 'real_user', scopes: ['hamta:benchmark'] },
  );
  assert.equal(bound.primaryAnnotatorId, 'real_user');
  assert.equal(bound.reviewerId, undefined);
  assert.equal(bound.reviewState, 'IN_REVIEW');
});

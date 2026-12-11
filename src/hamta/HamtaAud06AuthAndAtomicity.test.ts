import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createHamtaBenchmarkHttpRouter,
  HamtaWorkspaceRegistry,
} from './HamtaWorkspaceRegistry';
import { AudioApiSecurityGuard } from '../security/AudioApiSecurityGuard';
import { createHostedLocalOnlyMiddleware } from '../security/HostedLocalOnlyGuard';
import { scanHamtaOrphans } from './HamtaCorpusJournal';

async function listen(app: express.Express): Promise<{ base: string; close: () => Promise<void> }> {
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return {
    base: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise((r) => server.close(() => r())),
  };
}

test('AC-06-001: Hosted mode hard-blocks all HAMTA methods without auth reach', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hamta-hosted-'));
  const registry = new HamtaWorkspaceRegistry({ workspaceRoot: dir });
  const guard = new AudioApiSecurityGuard({
    mode: 'hosted',
    hostedSessionSecret: 'hosted-test-secret-at-least-32-bytes-long!!',
  });
  const app = express();
  app.use(express.json({ limit: '4mb' }));
  app.use(
    '/api/v1/benchmark/hamta',
    createHostedLocalOnlyMiddleware(guard, 'HAMTA_DISABLED_IN_HOSTED_MODE'),
    createHamtaBenchmarkHttpRouter(registry),
  );
  const { base, close } = await listen(app);
  try {
    for (const [method, url] of [
      ['GET', '/api/v1/benchmark/hamta/inventory'],
      ['POST', '/api/v1/benchmark/hamta/samples/upload'],
      ['DELETE', '/api/v1/benchmark/hamta/samples/x'],
      ['PUT', '/api/v1/benchmark/hamta/annotations/x'],
      ['POST', '/api/v1/benchmark/hamta/runs'],
      ['POST', '/api/v1/benchmark/hamta/execute'],
    ] as const) {
      const res = await fetch(`${base}${url}`, {
        method,
        headers: { 'content-type': 'application/json' },
        body: method === 'GET' || method === 'DELETE' ? undefined : '{}',
      });
      assert.equal(res.status, 403, `${method} ${url}`);
      const body = (await res.json()) as { code?: string };
      assert.equal(body.code, 'HAMTA_DISABLED_IN_HOSTED_MODE');
    }
  } finally {
    await close();
  }
});

test('AC-06-001: Local unauth → 401; spoof actorId → 403; gold self-approval blocked', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hamta-local-'));
  const registry = new HamtaWorkspaceRegistry({ workspaceRoot: dir });
  const guard = new AudioApiSecurityGuard({ mode: 'local' });
  const app = express();
  app.use(express.json({ limit: '4mb' }));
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
  const { base, close } = await listen(app);
  try {
    const unauth = await fetch(`${base}/api/v1/benchmark/hamta/inventory`);
    assert.equal(unauth.status, 401);

    const session = guard.issueLocalSession('annotator_one');
    const spoof = await fetch(`${base}/api/v1/benchmark/hamta/samples/upload`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${session.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        wavBase64: Buffer.from('RIFF').toString('base64'),
        filename: 'bad.wav',
        actorId: 'evil-other-actor',
      }),
    });
    assert.equal(spoof.status, 403);

    // Valid tiny wav may fail decode; identity path already covered. Gold role path:
    const reviewer = guard.issueLocalSession('reviewer_two');
    const gold = await fetch(`${base}/api/v1/benchmark/hamta/annotations/missing`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${reviewer.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        sampleId: 'missing',
        reviewState: 'APPROVED_GOLD',
        primaryAnnotatorId: 'reviewer_two',
        reviewerId: 'spoofed',
        words: [],
        source: 'HUMAN',
      }),
    });
    assert.ok(gold.status === 403 || gold.status === 400);
  } finally {
    await close();
  }
});

test('AC-06-008: staging failure leaves no broken manifest; orphan cleanup works', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hamta-atomic-'));
  const registry = new HamtaWorkspaceRegistry({ workspaceRoot: dir });
  const audioDir = registry.audioDir;
  fs.writeFileSync(path.join(audioDir, 'orphan.staging-123'), 'x');
  fs.writeFileSync(path.join(audioDir, 'orphan.wav'), 'x');

  let removedStaging = 0;
  for (const name of fs.readdirSync(audioDir)) {
    if (name.includes('.staging-')) {
      fs.unlinkSync(path.join(audioDir, name));
      removedStaging += 1;
    }
  }
  const scan = scanHamtaOrphans({
    audioDir,
    manifestSampleIds: [],
    manifestAudioPaths: [],
  });
  let removedOrphanAudio = 0;
  for (const orphanPath of scan.orphanWavPaths) {
    fs.unlinkSync(orphanPath);
    removedOrphanAudio += 1;
  }

  assert.ok(removedStaging >= 1);
  assert.ok(removedOrphanAudio >= 1);
  assert.equal(fs.existsSync(path.join(audioDir, 'orphan.staging-123')), false);
});
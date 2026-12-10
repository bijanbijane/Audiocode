import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createHostedLocalOnlyMiddleware } from './HostedLocalOnlyGuard';
import { AudioApiSecurityGuard } from './AudioApiSecurityGuard';

async function withServer(
  mode: 'local' | 'hosted',
  run: (base: string) => Promise<void>,
): Promise<void> {
  const guard = new AudioApiSecurityGuard({
    mode,
    hostedSessionSecret:
      mode === 'hosted' ? 'hosted-test-secret-at-least-32-bytes-long!!' : undefined,
  });
  const app = express();
  app.use('/lab', createHostedLocalOnlyMiddleware(guard, 'LAB_DISABLED_IN_HOSTED_MODE'));
  app.get('/lab/x', (_req, res) => res.json({ ok: true }));
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    await run(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

test('AC-06-006 Path B: Hosted boot blocks local-only surface', async () => {
  await withServer('hosted', async (base) => {
    const res = await fetch(`${base}/lab/x`);
    assert.equal(res.status, 403);
    const body = (await res.json()) as { code?: string };
    assert.equal(body.code, 'LAB_DISABLED_IN_HOSTED_MODE');
  });
});

test('AC-06-006 Path B: Local mode allows local-only surface', async () => {
  await withServer('local', async (base) => {
    const res = await fetch(`${base}/lab/x`);
    assert.equal(res.status, 200);
  });
});

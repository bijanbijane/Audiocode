import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import {
  DEFAULT_APP_PORT,
  PortInUseError,
  preflightPortAvailable,
  resolveAppPort,
  resolveViteBindHost,
  listenHttpServer,
  mapListenError,
} from './AppPortContract';

test('AC-08-002: default bind is loopback; LAN only with opt-in', () => {
  const def = resolveViteBindHost({});
  assert.equal(def.bindHost, '127.0.0.1');
  assert.equal(def.bindMode, 'loopback');
  assert.deepEqual([...def.allowedHosts], ['localhost', '127.0.0.1']);
  assert.ok(!def.allowedHosts.includes('evil.example'));
  const lan = resolveViteBindHost({
    AVAPARDAZ_ALLOW_LAN_BIND: '1',
    AVAPARDAZ_ALLOWED_HOSTS: 'studio.local,lan.host',
  });
  assert.equal(lan.bindMode, 'lan');
  assert.equal(lan.bindHost, '0.0.0.0');
  assert.ok(lan.allowedHosts.includes('studio.local'));
  assert.ok(lan.allowedHosts.includes('lan.host'));
});

test('AC-08-002: vite config + scripts default to loopback (no allowedHosts true / no 0.0.0.0 default)', () => {
  const vite = fs.readFileSync('vite.config.ts', 'utf8');
  const pkg = fs.readFileSync('package.json', 'utf8');
  // Match config assignment only — ignore comments that mention the forbidden pattern.
  assert.doesNotMatch(vite, /^\s*allowedHosts:\s*true\b/m);
  assert.match(vite, /allowedHosts:\s*\[\.\.\.appNetwork\.allowedHosts\]/);
  assert.doesNotMatch(pkg, /--host\s+0\.0\.0\.0/);
  assert.match(pkg, /--host\s+127\.0\.0\.1/);
});

test('AC-08-001: APP_PORT is single source; default not 3000 collision bait', () => {
  assert.equal(resolveAppPort({}), DEFAULT_APP_PORT);
  assert.equal(resolveAppPort({ APP_PORT: '3911' }), 3911);
  assert.notEqual(DEFAULT_APP_PORT, 3000);
});

test('AC-08-001: occupied isolated port → PORT_IN_USE; clean bind succeeds', async () => {
  const holder = net.createServer();
  await new Promise<void>((r) => holder.listen(0, '127.0.0.1', () => r()));
  const addr = holder.address();
  assert.ok(addr && typeof addr === 'object');
  const port = addr.port;
  await assert.rejects(
    preflightPortAvailable({ host: '127.0.0.1', port }),
    (err: unknown) => err instanceof PortInUseError && (err as PortInUseError).code === 'PORT_IN_USE',
  );
  await new Promise<void>((r) => holder.close(() => r()));
  await preflightPortAvailable({ host: '127.0.0.1', port });
});

test('AC-08-009: mapListenError types EADDRINUSE/EACCES', () => {
  const a = mapListenError(Object.assign(new Error('busy'), { code: 'EADDRINUSE' }), '127.0.0.1', 9);
  assert.equal((a as PortInUseError).code, 'PORT_IN_USE');
  const b = mapListenError(Object.assign(new Error('denied'), { code: 'EACCES' }), '127.0.0.1', 9);
  assert.equal((b as unknown as { code: string }).code, 'PORT_PERMISSION_DENIED');
});

test('AC-08-009: listenHttpServer success path', async () => {
  const server = net.createServer();
  await listenHttpServer({ server: server as never, port: 0, host: '127.0.0.1' });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  await new Promise<void>((r) => server.close(() => r()));
});

test('AC-08-009: listenHttpServer on occupied port → PORT_IN_USE (isolated child holder)', async () => {
  const holder = net.createServer();
  await new Promise<void>((r) => holder.listen(0, '127.0.0.1', () => r()));
  const addr = holder.address();
  assert.ok(addr && typeof addr === 'object');
  const port = addr.port;
  const challenger = net.createServer();
  await assert.rejects(
    listenHttpServer({ server: challenger as never, port, host: '127.0.0.1' }),
    (err: unknown) => err instanceof PortInUseError && err.code === 'PORT_IN_USE',
  );
  await new Promise<void>((r) => holder.close(() => r()));
});

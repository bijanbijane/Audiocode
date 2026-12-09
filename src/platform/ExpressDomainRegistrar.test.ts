import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createExpressDomainRegistry,
  listAuthoritativeRouteFamilies,
  mountExpressDomainRouters,
} from './ExpressDomainRegistrar.ts';

test('AC-02-006/007: domain registrar mounts routers and tracks ownership', () => {
  const calls: string[] = [];
  const app = {
    use: (path: string) => {
      calls.push(path);
    },
    get: () => undefined,
    post: () => undefined,
  };

  const registry = createExpressDomainRegistry([
    {
      family: 'SHAHAB',
      owner: 'ShahabHttpRouter',
      mountPath: '/api/shahab',
      authoritative: true,
      router: ((_req: unknown, _res: unknown, next: () => void) => next()) as never,
    },
    {
      family: 'LICENSE_COMPAT',
      owner: 'PlatformApiCompatibilityProxy',
      mountPath: '/api/v1/license',
      authoritative: false,
      compatibilityOnly: true,
      router: ((_req: unknown, _res: unknown, next: () => void) => next()) as never,
    },
  ]);

  const mounted = mountExpressDomainRouters(app as never, registry);
  assert.deepEqual(mounted, ['SHAHAB@/api/shahab', 'LICENSE_COMPAT@/api/v1/license']);
  assert.deepEqual(calls, ['/api/shahab', '/api/v1/license']);
  assert.deepEqual(listAuthoritativeRouteFamilies(registry), ['SHAHAB']);
});

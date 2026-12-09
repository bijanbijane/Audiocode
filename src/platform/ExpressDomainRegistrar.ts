/**
 * AC-02-006 / AC-02-007 — Domain router mounting composition for Express.
 * Keeps server.ts as a thin bootstrap that delegates mounts here.
 */

import type express from 'express';

export type ExpressLike = Pick<express.Express, 'use' | 'get' | 'post'>;

export interface DomainRouterMount {
  readonly family: string;
  readonly owner: string;
  readonly mountPath: string;
  readonly authoritative: boolean;
  readonly compatibilityOnly?: boolean;
  readonly router: express.RequestHandler;
}

export interface ExpressDomainRegistry {
  readonly mounts: readonly DomainRouterMount[];
}

export function createExpressDomainRegistry(
  mounts: readonly DomainRouterMount[],
): ExpressDomainRegistry {
  return { mounts: mounts.slice() };
}

export function mountExpressDomainRouters(
  app: ExpressLike,
  registry: ExpressDomainRegistry,
): readonly string[] {
  const mounted: string[] = [];
  for (const entry of registry.mounts) {
    app.use(entry.mountPath, entry.router);
    mounted.push(`${entry.family}@${entry.mountPath}`);
  }
  return mounted;
}

export function listAuthoritativeRouteFamilies(
  registry: ExpressDomainRegistry,
): readonly string[] {
  return registry.mounts.filter((m) => m.authoritative).map((m) => m.family);
}

/**
 * AC-02-006 slice — Sandbox Studio HTTP access gate extracted from server composition.
 * Keeps bearer/token + membership checks out of the monolithic server bootstrap.
 */

import crypto from 'node:crypto';
import type express from 'express';
import { GLOBAL_PLATFORM_CONTROL_PLANE } from './PlatformControlPlaneEngine.ts';
import type { OrganizationRole } from './PlatformContractsAndSchemas.ts';
import { getActiveOrganizationRoleForOperation } from '../security/AuthorizationPolicyEngine.ts';

export interface SandboxStudioScope {
  readonly tenantId: string;
  readonly operatorId: string;
  readonly operatorRole: OrganizationRole;
}

export function getSandboxStudioScope(res: express.Response): SandboxStudioScope {
  const scope = res.locals.sandboxStudioScope as SandboxStudioScope | undefined;
  if (!scope) {
    throw new Error('SANDBOX_STUDIO_SCOPE_UNAVAILABLE');
  }
  return scope;
}

/**
 * Sandbox-only routes are disabled unless explicitly provisioned with a tenant,
 * operator, and high-entropy bearer token. No demo tenant identity is hardcoded.
 */
export function createRequireSandboxStudioAccess(): express.RequestHandler {
  return (req, res, next) => {
    const enabled = process.env.ENABLE_SANDBOX_STUDIO_ROUTES === 'true';
    const tenantId = process.env.AVAPARDAZ_SANDBOX_TENANT_ID?.trim();
    const operatorId = process.env.AVAPARDAZ_SANDBOX_OPERATOR_ID?.trim();
    const expectedToken = process.env.AVAPARDAZ_SANDBOX_STUDIO_TOKEN ?? '';

    if (!enabled || !tenantId || !operatorId || expectedToken.length < 32) {
      res.status(404).json({ error: 'SANDBOX_STUDIO_DISABLED' });
      return;
    }

    const authorization = req.headers.authorization ?? '';
    const suppliedToken = authorization.startsWith('Bearer ')
      ? authorization.slice('Bearer '.length)
      : '';
    const suppliedBytes = Buffer.from(suppliedToken);
    const expectedBytes = Buffer.from(expectedToken);
    if (
      suppliedBytes.byteLength !== expectedBytes.byteLength ||
      !crypto.timingSafeEqual(suppliedBytes, expectedBytes)
    ) {
      res.status(401).json({ error: 'SANDBOX_STUDIO_UNAUTHORIZED' });
      return;
    }

    const operatorRole = getActiveOrganizationRoleForOperation(
      GLOBAL_PLATFORM_CONTROL_PLANE,
      tenantId,
      operatorId,
      'ML_ROLLBACK_DEPLOYMENT',
    );
    if (!operatorRole) {
      res.status(403).json({ error: 'SANDBOX_STUDIO_MEMBERSHIP_REQUIRED' });
      return;
    }

    res.locals.sandboxStudioScope = {
      tenantId,
      operatorId,
      operatorRole,
    } satisfies SandboxStudioScope;
    next();
  };
}

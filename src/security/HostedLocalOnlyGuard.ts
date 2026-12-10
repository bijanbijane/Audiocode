import type { Request, Response, NextFunction, RequestHandler } from 'express';
import type { AudioApiSecurityGuard } from './AudioApiSecurityGuard';

/**
 * AC-06-001 / AC-06-006 Path B: Map-backed / Lab surfaces must not be reachable in Hosted mode.
 */
export function createHostedLocalOnlyMiddleware(
  securityGuard: AudioApiSecurityGuard,
  surfaceCode: string,
): RequestHandler {
  return (_req: Request, res: Response, next: NextFunction): void => {
    if (securityGuard.config.mode === 'hosted') {
      res.status(403).json({
        error: surfaceCode,
        code: surfaceCode,
        message: 'This surface is Local/Sandbox-only and is disabled in Hosted mode.',
      });
      return;
    }
    next();
  };
}

export function isHostedDeployment(securityGuard: AudioApiSecurityGuard): boolean {
  return securityGuard.config.mode === 'hosted';
}

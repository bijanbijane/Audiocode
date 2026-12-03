import express from 'express';
import type { PlatformControlPlaneGateway } from './PlatformControlPlaneGateway';

export function createPlatformControlPlaneHttpRouter(
  gateway: PlatformControlPlaneGateway,
): express.Router {
  const router = express.Router();
  const base = '/api/v1/platform';

  router.post(`${base}/bootstrap`, (req, res) => {
    const tokenHeader = String(req.headers['x-platform-bootstrap-token'] ?? req.headers.authorization ?? '');
    const out = gateway.bootstrap(tokenHeader);
    res.status(out.status).json(out.body);
  });

  router.get(`${base}/overview`, (req, res) => {
    const out = gateway.getOverview(String(req.headers.authorization ?? ''));
    res.status(out.status).json(out.body);
  });

  router.post(`${base}/projects`, (req, res) => {
    const out = gateway.createProject(
      String(req.headers.authorization ?? ''),
      (req.body ?? {}) as { projectName?: string; environment?: 'DEVELOPMENT' | 'STAGING' | 'PRODUCTION' },
    );
    res.status(out.status).json(out.body);
  });

  router.post(`${base}/api-keys`, (req, res) => {
    const out = gateway.issueApiKey(
      String(req.headers.authorization ?? ''),
      (req.body ?? {}) as { projectId?: string; name?: string; scopes?: string[] },
    );
    res.status(out.status).json(out.body);
  });

  router.post(`${base}/api-keys/:credId/rotate`, (req, res) => {
    const out = gateway.rotateApiKey(
      String(req.headers.authorization ?? ''),
      req.params.credId,
      (req.body ?? {}) as { overlapHours?: number },
    );
    res.status(out.status).json(out.body);
  });

  router.post(`${base}/api-keys/:credId/revoke`, (req, res) => {
    const out = gateway.revokeApiKey(String(req.headers.authorization ?? ''), req.params.credId);
    res.status(out.status).json(out.body);
  });

  router.post(`${base}/invoices/issue`, (req, res) => {
    const out = gateway.issueInvoice(String(req.headers.authorization ?? ''));
    res.status(out.status).json(out.body);
  });

  router.post(`${base}/webhooks`, (req, res) => {
    const out = gateway.registerWebhook(
      String(req.headers.authorization ?? ''),
      (req.body ?? {}) as { url?: string; eventSubscriptions?: string[] },
    );
    res.status(out.status).json(out.body);
  });

  router.post(`${base}/webhooks/test-dispatch`, (req, res) => {
    const out = gateway.dispatchTestWebhook(
      String(req.headers.authorization ?? ''),
      (req.body ?? {}) as { simulateFailure?: boolean },
    );
    res.status(out.status).json(out.body);
  });

  router.post(`${base}/webhooks/:deliveryId/replay`, (req, res) => {
    const out = gateway.replayWebhook(String(req.headers.authorization ?? ''), req.params.deliveryId);
    res.status(out.status).json(out.body);
  });

  router.post(`${base}/region-check`, (req, res) => {
    const out = gateway.checkRegion(
      String(req.headers.authorization ?? ''),
      (req.body ?? {}) as { regionId?: string },
    );
    res.status(out.status).json(out.body);
  });

  return router;
}

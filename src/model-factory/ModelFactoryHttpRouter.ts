import express from 'express';
import type { ModelFactoryGateway } from './ModelFactoryGateway';

function bearerFromReq(req: express.Request): string {
  return String(req.headers.authorization ?? '');
}

export function createModelFactoryHttpRouter(gateway: ModelFactoryGateway): express.Router {
  const router = express.Router();

  router.get('/v1/ml/overview', (req, res) => {
    const out = gateway.getOverview(bearerFromReq(req));
    res.status(out.status).json(out.body);
  });

  router.post('/v1/ml/models/:modelVersionId/optimize', (req, res) => {
    const body = (req.body ?? {}) as { newVersion?: string; technique?: string };
    const out = gateway.optimizeModel({
      bearerToken: bearerFromReq(req),
      modelVersionId: req.params.modelVersionId,
      newVersion: body.newVersion,
      technique: body.technique,
    });
    res.status(out.status).json(out.body);
  });

  router.post('/v1/ml/deployments/:deploymentId/rollback', (req, res) => {
    const body = (req.body ?? {}) as { reason?: string };
    const out = gateway.rollbackDeployment({
      bearerToken: bearerFromReq(req),
      deploymentId: req.params.deploymentId,
      reason: body.reason,
    });
    res.status(out.status).json(out.body);
  });

  return router;
}

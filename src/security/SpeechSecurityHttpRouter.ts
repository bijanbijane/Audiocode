import express from 'express';
import type { SpeechSecurityGateway } from './SpeechSecurityGateway';

function extractBearerToken(req: express.Request): string {
  const header = req.headers.authorization ?? '';
  return header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
}

export function createSpeechSecurityHttpRouter(gateway: SpeechSecurityGateway): express.Router {
  const router = express.Router();

  router.get('/v1/security/overview', (req, res) => {
    const out = gateway.getOverview({ bearerToken: extractBearerToken(req) });
    res.status(out.status).json(out.body);
  });

  router.post('/v1/security/pii-redact', (req, res) => {
    const body = (req.body ?? {}) as { recordingId?: string; originalTranscript?: string };
    const out = gateway.redactPii({
      bearerToken: extractBearerToken(req),
      recordingId: body.recordingId,
      originalTranscript: body.originalTranscript,
    });
    res.status(out.status).json(out.body);
  });

  router.post('/v1/security/recordings/:recordingId/cascade-delete', (req, res) => {
    const out = gateway.cascadeDelete({
      bearerToken: extractBearerToken(req),
      recordingId: req.params.recordingId,
    });
    res.status(out.status).json(out.body);
  });

  return router;
}

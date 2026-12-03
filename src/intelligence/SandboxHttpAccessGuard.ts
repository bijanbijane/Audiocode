/**
 * PHASE 11 — FAIL-CLOSED SANDBOX HTTP ACCESS GUARD
 * Ensures sandbox routes are disabled in production (throwing at startup if misconfigured)
 * and enforces Bearer token authentication, Same-Origin headers, and 256 KiB JSON limits.
 */

import crypto from 'node:crypto';
import express from 'express';
import type { PlatformControlPlaneService } from '../platform/PlatformControlPlaneEngine';
import type { PlatformDataPlaneGateway } from '../platform/PlatformDataPlaneGateway';
import type { GranularProcessingConsent, SpeechCapabilityId } from './SpeechIntelligenceContracts';

export interface SandboxRuntimePolicy {
  readonly enabled: boolean;
  readonly misconfigured: boolean;
  readonly token: string;
}

export function resolveSandboxRuntimePolicy(env: {
  readonly NODE_ENV?: string;
  readonly ENABLE_INTELLIGENCE_SANDBOX_ROUTES?: string;
  readonly INTELLIGENCE_SANDBOX_TOKEN?: string;
}): SandboxRuntimePolicy {
  const isProd = env.NODE_ENV === 'production';
  const enabled = env.ENABLE_INTELLIGENCE_SANDBOX_ROUTES === 'true';

  if (isProd && enabled) {
    throw new Error(
      'SECURITY_FATAL: ENABLE_INTELLIGENCE_SANDBOX_ROUTES=true is strictly forbidden when NODE_ENV=production.',
    );
  }

  if (!enabled) {
    return { enabled: false, misconfigured: false, token: '' };
  }

  const token = env.INTELLIGENCE_SANDBOX_TOKEN?.trim() ?? '';
  if (token.length < 32) {
    return { enabled: true, misconfigured: true, token: '' };
  }

  return { enabled: true, misconfigured: false, token };
}

export function createSpeechIntelligenceSandboxRouter(options: {
  readonly gateway: PlatformDataPlaneGateway;
  readonly controlPlane: PlatformControlPlaneService;
  readonly config: SandboxRuntimePolicy;
}): express.Router {
  const router = express.Router();
  const basePath = '/api/v1/intelligence/sandbox';

  router.use(basePath, (req, res, next) => {
    if (!options.config.enabled) {
      res.status(404).json({ error: 'SANDBOX_DISABLED' });
      return;
    }
    if (options.config.misconfigured) {
      res.status(503).json({
        error: 'SANDBOX_MISCONFIGURED',
        message: 'INTELLIGENCE_SANDBOX_TOKEN must be at least 32 characters.',
      });
      return;
    }

    const authHeader = String(req.headers.authorization ?? '');
    const supplied = authHeader.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : '';
    const suppliedBytes = Buffer.from(supplied);
    const expectedBytes = Buffer.from(options.config.token);
    if (
      suppliedBytes.byteLength !== expectedBytes.byteLength ||
      !crypto.timingSafeEqual(suppliedBytes, expectedBytes)
    ) {
      res.status(401).json({ error: 'UNAUTHORIZED', message: 'Invalid sandbox bearer token.' });
      return;
    }

    const method = req.method.toUpperCase();
    if (method !== 'GET' && req.headers['x-requested-with'] !== 'AvapardazSandbox') {
      res.status(403).json({
        error: 'FORBIDDEN_HEADER',
        message: 'Missing required X-Requested-With: AvapardazSandbox header.',
      });
      return;
    }

    next();
  });

  router.use(basePath, express.json({ limit: '256kb' }));

  router.get(`${basePath}/overview`, (_req, res) => {
    res.json({
      capabilities: options.gateway.getCapabilitiesList(),
      connectors: options.gateway.getConnectorsList('org_avapardaz_sandbox'),
    });
  });

  router.post(`${basePath}/run-dag`, (req, res) => {
    const body = (req.body ?? {}) as {
      recordingId?: string;
      segments?: Array<{ segmentId: string; startSec: number; endSec: number; text: string }>;
      capabilities?: SpeechCapabilityId[];
      consent?: Partial<GranularProcessingConsent>;
    };
    const out = options.gateway.executeIntelligenceDagForTenant({
      tenantId: 'org_avapardaz_sandbox',
      recordingId: body.recordingId?.trim() || 'rec_sandbox_01',
      segments: body.segments,
      capabilities: body.capabilities ?? ['speech.subtitles'],
      consent: body.consent ?? {},
    });
    res.status(200).json(out);
  });

  router.post(`${basePath}/search`, (req, res) => {
    const body = (req.body ?? {}) as { recordingId?: string; query?: string };
    const results = options.gateway.searchSemanticForTenant({
      tenantId: 'org_avapardaz_sandbox',
      recordingId: body.recordingId?.trim() || 'rec_sandbox_01',
      query: body.query ?? '',
    });
    res.json({ results });
  });

  router.delete(`${basePath}/recordings/:recordingId`, (req, res) => {
    const recId = req.params.recordingId;
    if (req.headers['x-confirm-recording-id'] !== recId) {
      res.status(400).json({
        error: { message: 'X-Confirm-Recording-Id header must match target recordingId.' },
      });
      return;
    }
    const deleted = options.gateway.cascadeDeleteRecordingForTenant({
      tenantId: 'org_avapardaz_sandbox',
      recordingId: recId,
    });
    res.json(deleted);
  });

  router.post(`${basePath}/realtime-sim`, (_req, res) => {
    res.json(options.gateway.simulateRealtimeBackpressure());
  });

  return router;
}

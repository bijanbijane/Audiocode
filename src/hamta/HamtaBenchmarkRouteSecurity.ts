/**
 * AC-03-001 / AC-03-002 — HAMTA benchmark HTTP access control.
 * Principal comes from AudioApiSecurityGuard (`res.locals.avapardazAuth`).
 * Annotator/reviewer ids are never trusted from the JSON body.
 */

import type { RequestHandler } from 'express';

export interface HamtaBenchmarkPrincipal {
  readonly ownerId: string;
  readonly subject: string;
  readonly sessionId?: string;
  readonly scopes: readonly string[];
}

const MUTATION_WINDOW_MS = 60_000;
const MUTATION_LIMIT = 30;
const MAX_WAV_BASE64_CHARS = 12_000_000;

const mutationHits = new Map<string, number[]>();

export function readHamtaBenchmarkPrincipal(
  locals: Record<string, unknown> | undefined,
): HamtaBenchmarkPrincipal | null {
  const raw = locals?.avapardazAuth as
    | {
        ownerId?: string;
        subject?: string;
        sessionId?: string;
        scopes?: readonly string[];
      }
    | undefined;
  if (!raw || typeof raw.ownerId !== 'string' || typeof raw.subject !== 'string') return null;
  if (!raw.ownerId.trim() || !raw.subject.trim()) return null;
  return {
    ownerId: raw.ownerId.trim(),
    subject: raw.subject.trim(),
    sessionId: raw.sessionId,
    scopes: Array.isArray(raw.scopes) ? raw.scopes : [],
  };
}

export function principalMayAccessHamtaBenchmark(principal: HamtaBenchmarkPrincipal): boolean {
  return principal.scopes.some(
    (scope) =>
      scope === '*' ||
      scope === 'hamta:benchmark' ||
      scope === 'hamta:*' ||
      scope === 'processing:*',
  );
}

export function consumeHamtaMutationBudget(ownerId: string, nowMs = Date.now()): boolean {
  const recent = (mutationHits.get(ownerId) ?? []).filter((t) => nowMs - t < MUTATION_WINDOW_MS);
  if (recent.length >= MUTATION_LIMIT) {
    mutationHits.set(ownerId, recent);
    return false;
  }
  recent.push(nowMs);
  mutationHits.set(ownerId, recent);
  return true;
}

export function wavPayloadWithinLimit(wavBase64: unknown): boolean {
  return typeof wavBase64 !== 'string' || wavBase64.length <= MAX_WAV_BASE64_CHARS;
}

export interface AnnotationActorFields {
  primaryAnnotatorId?: string;
  annotatorId?: string;
  reviewerId?: string;
  reviewState?: string;
}

/** Binds actor ids to the authenticated subject. Gold approval is a separate route. */
export function bindAnnotationActorsFromPrincipal<T extends AnnotationActorFields>(
  body: T,
  principal: HamtaBenchmarkPrincipal,
): T {
  const next: T = { ...body, primaryAnnotatorId: principal.subject, annotatorId: principal.subject };
  delete next.reviewerId;
  if (next.reviewState === 'APPROVED_GOLD') {
    next.reviewState = 'IN_REVIEW';
  }
  return next;
}

export function requireHamtaBenchmarkAccess(): RequestHandler {
  return (req, res, next) => {
    const principal = readHamtaBenchmarkPrincipal(res.locals as Record<string, unknown>);
    if (!principal) {
      res.status(401).json({
        error: 'AUTH_TOKEN_MISSING',
        code: 'AUTH_TOKEN_MISSING',
        message: 'HAMTA benchmark routes require an authenticated principal.',
      });
      return;
    }
    if (!principalMayAccessHamtaBenchmark(principal)) {
      res.status(403).json({
        error: 'INSUFFICIENT_SCOPE',
        code: 'INSUFFICIENT_SCOPE',
        message: 'Principal lacks hamta:benchmark scope.',
      });
      return;
    }
    const method = req.method.toUpperCase();
    if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
      if (!consumeHamtaMutationBudget(principal.ownerId)) {
        res.status(429).json({
          error: 'RATE_LIMITED',
          code: 'HAMTA_BENCHMARK_RATE_LIMIT',
          message: 'Too many HAMTA benchmark mutations.',
        });
        return;
      }
      const body = req.body as { wavBase64?: unknown } | undefined;
      if (body && !wavPayloadWithinLimit(body.wavBase64)) {
        res.status(413).json({
          error: 'PAYLOAD_TOO_LARGE',
          code: 'HAMTA_WAV_PAYLOAD_LIMIT',
          message: 'WAV payload exceeds the HAMTA benchmark limit.',
        });
        return;
      }
    }
    next();
  };
}

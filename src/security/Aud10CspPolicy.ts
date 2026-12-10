/**
 * AC-10-009 — Enforced CSP for active HTML topologies (Cloudflare frontend Worker + Nginx web).
 */

export const AUDIOCODE_CSP_ENFORCE = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
].join('; ');

export const ACTIVE_HTML_TOPOLOGIES = [
  'cloudflare/frontend',
  'deploy/web/nginx',
  'deploy/nginx',
] as const;

export function applyCspHeaders(headers: Headers): Headers {
  const next = new Headers(headers);
  next.set('Content-Security-Policy', AUDIOCODE_CSP_ENFORCE);
  return next;
}

export function nginxCspAddHeaderLine(): string {
  return `add_header Content-Security-Policy "${AUDIOCODE_CSP_ENFORCE}" always;`;
}

export function assertCspIsEnforceNotReportOnly(headerValue: string): void {
  if (/report-only/i.test(headerValue)) {
    throw new Error('CSP_REPORT_ONLY_NOT_ACCEPTABLE');
  }
  if (!/default-src\s+'self'/.test(headerValue)) {
    throw new Error('CSP_MISSING_DEFAULT_SRC');
  }
  if (/unsafe-eval/.test(headerValue) && !/wasm-unsafe-eval/.test(headerValue)) {
    throw new Error('CSP_UNSAFE_EVAL_FORBIDDEN');
  }
}

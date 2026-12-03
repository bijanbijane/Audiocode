const SENSITIVE_KEY_RE =
  /^(token|secret|password|passwd|authorization|auth|cookie|api[-_]?key|bearer|audio|audioBase64|pcm|pcmFloat32|wav|wavBytes|transcript|rawText|normalizedText|filePath|path)$/i;

export function sanitizeDiagnosticString(input: unknown): string {
  const raw = typeof input === 'string' ? input : String(input ?? '');
  return raw
    .replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:[A-Za-z]:\\|\/(?:home|Users|tmp|var|etc|app|opt|root)\/)[^\s"'`<>|;)]+/g, '[REDACTED_PATH]')
    .trim();
}

export function sanitizeDiagnosticRecord(
  record: Record<string, unknown>,
  depth = 0,
): Record<string, unknown> {
  if (depth > 8) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (SENSITIVE_KEY_RE.test(key)) {
      out[key] = '[REDACTED]';
      continue;
    }
    if (typeof value === 'string') {
      out[key] = sanitizeDiagnosticString(value);
    } else if (Array.isArray(value)) {
      out[key] = value.slice(0, 50).map((item) => {
        if (typeof item === 'string') return sanitizeDiagnosticString(item);
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          return sanitizeDiagnosticRecord(item as Record<string, unknown>, depth + 1);
        }
        return item;
      });
    } else if (value && typeof value === 'object') {
      out[key] = sanitizeDiagnosticRecord(value as Record<string, unknown>, depth + 1);
    } else {
      out[key] = value;
    }
  }
  return out;
}

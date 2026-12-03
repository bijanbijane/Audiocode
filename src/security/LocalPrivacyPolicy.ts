export const LOCAL_PRIVACY_POLICY_VERSION = '1.0.0' as const;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function assertNoForbiddenKeys(value: unknown, depth = 0): void {
  if (depth > 32) {
    throw new Error('JSON_MAX_DEPTH_EXCEEDED');
  }
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) {
      assertNoForbiddenKeys(item, depth + 1);
    }
    return;
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new Error(`JSON_FORBIDDEN_KEY_REJECTED: ${key}`);
    }
    assertNoForbiddenKeys((value as Record<string, unknown>)[key], depth + 1);
  }
}

export function safeParseJsonWithGuards<T>(
  rawText: string,
  maxBytes = 4 * 1024 * 1024,
): T {
  if (typeof rawText !== 'string') {
    throw new Error('JSON_INPUT_MUST_BE_STRING');
  }
  if (rawText.length > maxBytes) {
    throw new Error(`JSON_PAYLOAD_TOO_LARGE: ${rawText.length} > ${maxBytes}`);
  }
  const parsed = JSON.parse(rawText) as unknown;
  assertNoForbiddenKeys(parsed);
  return parsed as T;
}

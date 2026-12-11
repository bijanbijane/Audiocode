/**
 * AC-08-005 Path B: Browser first-run model install requires local Express/Native provider.
 * Typed prerequisite — never claim standalone Browser install independence.
 */

export const BROWSER_MODEL_PROVIDER_PREREQUISITE_CODE = 'LOCAL_MODEL_PROVIDER_REQUIRED' as const;

export class BrowserModelProviderPrerequisiteError extends Error {
  readonly code = BROWSER_MODEL_PROVIDER_PREREQUISITE_CODE;
  constructor(
    readonly detailEn: string,
    readonly detailFa: string = 'نصب اولیه مدل مرورگر به سرویس محلی Express/Companion نیاز دارد.',
  ) {
    super(`${BROWSER_MODEL_PROVIDER_PREREQUISITE_CODE}: ${detailEn}`);
    this.name = 'BrowserModelProviderPrerequisiteError';
  }
}

export function isLocalModelProviderUnavailable(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof BrowserModelProviderPrerequisiteError) return true;
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const code = String((err as { code: unknown }).code);
    if (
      code === BROWSER_MODEL_PROVIDER_PREREQUISITE_CODE ||
      code === 'ECONNREFUSED' ||
      code === 'ENOTFOUND' ||
      code === 'FETCH_FAILED'
    ) {
      return true;
    }
  }
  const msg = err instanceof Error ? err.message : String(err);
  return (
    /Failed to fetch/i.test(msg) ||
    /ECONNREFUSED/i.test(msg) ||
    /NetworkError/i.test(msg) ||
    /load failed/i.test(msg)
  );
}

export function mapPrepareFailureToPrerequisite(params: {
  readonly networkOrHttpFailure: boolean;
  readonly httpStatus?: number;
  readonly message?: string;
}): BrowserModelProviderPrerequisiteError | null {
  if (!params.networkOrHttpFailure) return null;
  if (params.httpStatus === 404 || params.httpStatus === 502 || params.httpStatus === 503) {
    return new BrowserModelProviderPrerequisiteError(
      `Local model prepare endpoint unavailable (HTTP ${params.httpStatus}). Start Express with local model routes before Browser first-run install.`,
    );
  }
  return new BrowserModelProviderPrerequisiteError(
    params.message ??
      'Local Express/Companion model provider is required for Browser first-run install. Inference after a verified OPFS install remains local-only.',
  );
}

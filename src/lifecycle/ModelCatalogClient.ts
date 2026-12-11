/**
 * Fetch + verify signed model catalog for browser model delivery v2.
 */

import {
  DEFAULT_BROWSER_MODEL_ID,
  DEFAULT_BROWSER_MODEL_VERSION,
} from './modelCatalogPublicKeys';
import {
  findCatalogModel,
  ModelCatalogEntry,
  ModelCatalogVerifyError,
  SignedCatalogEnvelope,
  verifySignedModelCatalog,
} from './ModelManifestVerifier';

export interface ModelCatalogClientOptions {
  readonly fetchFn?: typeof fetch;
  readonly manifestUrl?: string;
  readonly signatureUrl?: string;
  readonly abortSignal?: AbortSignal;
  readonly cache?: { catalog: SignedCatalogEnvelope | null; raw?: Uint8Array };
}

const DEFAULT_MANIFEST_URL = '/api/v1/model-catalog/manifest.json';
const DEFAULT_SIGNATURE_URL = '/api/v1/model-catalog/manifest.sig';

export async function fetchVerifiedModelCatalog(
  options: ModelCatalogClientOptions = {},
): Promise<SignedCatalogEnvelope> {
  if (options.cache?.catalog) return options.cache.catalog;

  const fetchImpl = options.fetchFn ?? fetch;
  const manifestUrl = options.manifestUrl ?? DEFAULT_MANIFEST_URL;
  const signatureUrl = options.signatureUrl ?? DEFAULT_SIGNATURE_URL;

  const [manifestRes, sigRes] = await Promise.all([
    fetchImpl(manifestUrl, { method: 'GET', signal: options.abortSignal }),
    fetchImpl(signatureUrl, { method: 'GET', signal: options.abortSignal }),
  ]);

  if (!manifestRes.ok) {
    throw new ModelCatalogVerifyError(
      'MODEL_MANIFEST_INVALID',
      `Catalog manifest HTTP ${manifestRes.status}`,
    );
  }
  if (!sigRes.ok) {
    throw new ModelCatalogVerifyError(
      'MODEL_SIGNATURE_INVALID',
      `Catalog signature HTTP ${sigRes.status}`,
    );
  }

  const raw = new Uint8Array(await manifestRes.arrayBuffer());
  const signatureBase64Url = (await sigRes.text()).trim();
  const catalog = await verifySignedModelCatalog(raw, signatureBase64Url);
  if (options.cache) {
    options.cache.catalog = catalog;
    options.cache.raw = raw;
  }
  return catalog;
}

export async function getDefaultBrowserModelFromCatalog(
  options: ModelCatalogClientOptions = {},
): Promise<{ readonly catalog: SignedCatalogEnvelope; readonly model: ModelCatalogEntry }> {
  const catalog = await fetchVerifiedModelCatalog(options);
  const model = findCatalogModel(
    catalog,
    DEFAULT_BROWSER_MODEL_ID,
    DEFAULT_BROWSER_MODEL_VERSION,
  );
  if (!model) {
    throw new ModelCatalogVerifyError(
      'MODEL_MANIFEST_INVALID',
      `Default model ${DEFAULT_BROWSER_MODEL_ID}@${DEFAULT_BROWSER_MODEL_VERSION} missing from catalog.`,
    );
  }
  return { catalog, model };
}

export function isBrowserModelDeliveryV2Enabled(
  env: Record<string, unknown> | undefined = typeof import.meta !== 'undefined'
    ? (import.meta as { env?: Record<string, unknown> }).env
    : undefined,
): boolean {
  const raw = env?.VITE_BROWSER_MODEL_DELIVERY_V2;
  if (raw === undefined || raw === null || raw === '') return true;
  if (raw === false || raw === 0) return false;
  const text = String(raw).trim().toLowerCase();
  return !(text === '0' || text === 'false' || text === 'off' || text === 'legacy');
}

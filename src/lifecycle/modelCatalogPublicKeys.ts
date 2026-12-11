/** Pinned Ed25519 SPKI public keys for signed model catalogs (browser). */
export const MODEL_CATALOG_PUBLIC_KEYS: ReadonlyArray<{
  readonly keyId: string;
  readonly publicKeySpkiBase64: string;
}> = Object.freeze([
  Object.freeze({
    keyId: "audiocode-model-catalog-staging-ed25519-v1",
    publicKeySpkiBase64: "MCowBQYDK2VwAyEAkKXOwZa5YITCRrKM4MGY52dwwyaadgL4m+Ic8DYHxVk=",
  }),
]);

export const DEFAULT_MODEL_CATALOG_KEY_ID = "audiocode-model-catalog-staging-ed25519-v1" as const;
export const DEFAULT_MODEL_CATALOG_VERSION = "2026.12.11.staging.1" as const;
export const DEFAULT_BROWSER_MODEL_ID = "shenava-rizen-fa-fastconformer-int8" as const;
export const DEFAULT_BROWSER_MODEL_VERSION = "1.0.0" as const;

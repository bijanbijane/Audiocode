/**
 * Browser/Cloudflare stub for SafeModelSupplyChain.
 *
 * The real module uses Node crypto/fs/https/child_process and must never evaluate
 * in the Vite client bundle (import-time Node util.promisify of child_process.execFile
 * whitescreens Staging). Cloudflare builds alias to this file via vite.config.ts.
 */

export const ALLOWED_MODEL_DOWNLOAD_HOSTS: readonly string[] = Object.freeze([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'huggingface.co',
  'cas-server.xethub.hf.co',
  'cas-server.xethub-eu.hf.co',
  'transfer.xethub.hf.co',
  'transfer.xethub-eu.hf.co',
  'us.aws.cdn.hf.co',
  'us.gcp.cdn.hf.co',
  'cdn-lfs-us-1.hf.co',
  'cdn-lfs-eu-1.hf.co',
  'cas-bridge.xethub.hf.co',
]);

export type ModelSupplyChainErrorCode =
  | 'DOWNLOAD_INVALID_URL'
  | 'DOWNLOAD_INSECURE_PROTOCOL'
  | 'DOWNLOAD_URL_CREDENTIALS_FORBIDDEN'
  | 'DOWNLOAD_HOST_NOT_ALLOWED'
  | 'DOWNLOAD_PRIVATE_IP_BLOCKED'
  | 'DOWNLOAD_DNS_FAILED'
  | 'TOO_MANY_REDIRECTS'
  | 'DOWNLOAD_HTTP_ERROR'
  | 'DOWNLOAD_MAX_BYTES_EXCEEDED'
  | 'DOWNLOAD_BYTE_LENGTH_MISMATCH'
  | 'DOWNLOAD_SHA256_MISMATCH'
  | 'DOWNLOAD_SIGNATURE_INVALID'
  | 'DOWNLOAD_TIMEOUT'
  | 'DOWNLOAD_ABORTED'
  | 'TAR_PATH_TRAVERSAL_BLOCKED'
  | 'TAR_SYMLINK_FORBIDDEN'
  | 'TAR_HARDLINK_FORBIDDEN'
  | 'TAR_SPECIAL_FILE_FORBIDDEN'
  | 'TAR_ESCAPE_ROOT_BLOCKED'
  | 'TAR_DUPLICATE_ENTRY_BLOCKED'
  | 'TAR_MANIFEST_MISMATCH'
  | 'TAR_TOO_MANY_FILES'
  | 'TAR_BOMB_LIMIT_EXCEEDED'
  | 'TAR_EXTRACTION_FAILED'
  | 'SAFE_TAR_EXTRACTOR_UNAVAILABLE'
  | 'ATOMIC_ACTIVATION_VALIDATION_FAILED'
  | 'ATOMIC_ACTIVATION_FAILED'
  | 'BROWSER_RUNTIME_UNSUPPORTED';

export class ModelSupplyChainError extends Error {
  public readonly code: ModelSupplyChainErrorCode;

  constructor(code: ModelSupplyChainErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'ModelSupplyChainError';
    this.code = code;
  }
}

function unsupported(operation: string): never {
  throw new ModelSupplyChainError(
    'BROWSER_RUNTIME_UNSUPPORTED',
    `${operation} is Node/companion-only and is unavailable in the browser Cloudflare build.`,
  );
}

export function isPrivateOrLoopbackIp(_rawIp: string): boolean {
  return true;
}

export async function validateModelDownloadUrl(
  _rawUrl: string,
  _options?: unknown,
): Promise<never> {
  return unsupported('validateModelDownloadUrl');
}

export async function downloadFileWithRedirects(
  _url: string,
  _destPath: string,
  _options?: unknown,
): Promise<never> {
  return unsupported('downloadFileWithRedirects');
}

export async function extractTarBz2Safe(
  _archivePath: string,
  _destDir: string,
  _options?: unknown,
): Promise<never> {
  return unsupported('extractTarBz2Safe');
}

export async function activateDirectoryAtomically(_params: {
  readonly stagedDir: string;
  readonly targetDir: string;
  readonly validateStaged: (stagedDir: string) => boolean | Promise<boolean>;
}): Promise<never> {
  return unsupported('activateDirectoryAtomically');
}

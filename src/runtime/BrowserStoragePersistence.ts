/**
 * Classifies navigator.storage.persist() outcomes honestly.
 *
 * Important distinctions (do not conflate):
 * - API unavailable: persist/persisted missing → durability not guaranteed
 * - Denied / not granted: persist() returned false (browser heuristics / policy)
 * - Error: persist() threw (NotAllowedError, SecurityError, …)
 * - Granted: persist() true or already persisted()
 *
 * OPFS getDirectory availability is independent: browsers often deny persistent
 * storage while still allowing Origin Private File System for the session.
 */

export type PersistDecision = 'granted' | 'denied' | 'unavailable' | 'error';

/** Honest durability claim — never "permanent" / forever. */
export type DurabilityGuarantee =
  | 'browser_persistent_best_effort'
  | 'opfs_session_best_effort'
  | 'none';

export interface PersistOutcome {
  readonly decision: PersistDecision;
  readonly apiAvailable: boolean;
  readonly alreadyPersisted: boolean | null;
  /** True only when the browser reports persistence is in effect. */
  readonly persistGranted: boolean;
  readonly durabilityGuarantee: DurabilityGuarantee;
  readonly errorName: string | null;
  readonly messageFa: string;
  readonly messageEn: string;
}

export interface BrowserStoragePersistenceEnv {
  readonly navigator?: {
    readonly storage?: {
      readonly persist?: () => Promise<boolean>;
      readonly persisted?: () => Promise<boolean>;
      readonly getDirectory?: () => Promise<unknown>;
    };
  };
}

export interface OpfsProbeResult {
  readonly available: boolean;
  readonly status: 'operational' | 'unsupported' | 'permission_denied' | 'unavailable' | 'error';
  readonly errorName: string | null;
}

function messagesFor(
  decision: PersistDecision,
  opfsAvailable: boolean,
): { readonly messageFa: string; readonly messageEn: string } {
  switch (decision) {
    case 'granted':
      return {
        messageFa:
          'مرورگر ذخیره‌سازی پایدار را پذیرفت؛ احتمال پاک‌شدن کمتر است ولی تضمین مطلق دائمی نیست.',
        messageEn:
          'Browser granted persistent storage; eviction is less likely, but permanence is not absolute.',
      };
    case 'denied':
      return {
        messageFa: opfsAvailable
          ? 'مجوز ذخیره‌سازی پایدار داده نشد؛ OPFS در این نشست قابل استفاده است اما پایداری تضمین نشده است.'
          : 'مجوز ذخیره‌سازی پایدار داده نشد و پایداری داده‌ها تضمین نشده است.',
        messageEn: opfsAvailable
          ? 'Persistent-storage permission was not granted; OPFS may work this session but durability is not guaranteed.'
          : 'Persistent-storage permission was not granted; durability is not guaranteed.',
      };
    case 'unavailable':
      return {
        messageFa:
          'API ذخیره‌سازی پایدار در این محیط در دسترس نیست؛ پایداری داده‌ها تضمین نشده است.',
        messageEn:
          'Persistent Storage API is unavailable in this environment; durability is not guaranteed.',
      };
    case 'error':
      return {
        messageFa:
          'درخواست ذخیره‌سازی پایدار با خطا روبه‌رو شد؛ پایداری داده‌ها تضمین نشده است.',
        messageEn:
          'Persistent storage request failed; durability is not guaranteed.',
      };
    default:
      return {
        messageFa: 'وضعیت پایداری ذخیره‌سازی نامشخص است.',
        messageEn: 'Storage durability status is unknown.',
      };
  }
}

export function durabilityGuaranteeFor(params: {
  readonly opfsAvailable: boolean;
  readonly persistDecision: PersistDecision;
}): DurabilityGuarantee {
  if (params.persistDecision === 'granted') {
    return 'browser_persistent_best_effort';
  }
  if (params.opfsAvailable) {
    return 'opfs_session_best_effort';
  }
  return 'none';
}

function isPermissionError(error: unknown): boolean {
  const name =
    error && typeof error === 'object' && 'name' in error
      ? String((error as { name?: unknown }).name)
      : '';
  return name === 'NotAllowedError' || name === 'SecurityError';
}

export async function probeOpfsAvailability(
  env?: BrowserStoragePersistenceEnv,
): Promise<OpfsProbeResult> {
  const storage = (env?.navigator ?? (typeof navigator !== 'undefined' ? navigator : undefined))
    ?.storage;
  if (!storage || typeof storage.getDirectory !== 'function') {
    return { available: false, status: 'unsupported', errorName: null };
  }
  try {
    await storage.getDirectory();
    return { available: true, status: 'operational', errorName: null };
  } catch (error) {
    const name =
      error && typeof error === 'object' && 'name' in error
        ? String((error as { name?: unknown }).name)
        : 'Error';
    if (isPermissionError(error)) {
      return { available: false, status: 'permission_denied', errorName: name };
    }
    return { available: false, status: 'unavailable', errorName: name };
  }
}

/**
 * Probe `persisted()` then request `persist()` when needed.
 * Does not bypass browser policy; never invents a grant.
 */
export async function probeAndRequestPersistentStorage(params?: {
  readonly env?: BrowserStoragePersistenceEnv;
  readonly opfsAvailable?: boolean;
}): Promise<PersistOutcome> {
  const storage = (
    params?.env?.navigator ?? (typeof navigator !== 'undefined' ? navigator : undefined)
  )?.storage;
  const opfsAvailable = params?.opfsAvailable ?? false;

  const apiAvailable =
    Boolean(storage) &&
    typeof storage?.persist === 'function' &&
    typeof storage?.persisted === 'function';

  if (!apiAvailable) {
    const decision: PersistDecision = 'unavailable';
    const msgs = messagesFor(decision, opfsAvailable);
    return {
      decision,
      apiAvailable: false,
      alreadyPersisted: null,
      persistGranted: false,
      durabilityGuarantee: durabilityGuaranteeFor({
        opfsAvailable,
        persistDecision: decision,
      }),
      errorName: null,
      ...msgs,
    };
  }

  let alreadyPersisted: boolean | null = null;
  try {
    alreadyPersisted = await storage!.persisted!();
  } catch (error) {
    const name =
      error && typeof error === 'object' && 'name' in error
        ? String((error as { name?: unknown }).name)
        : 'Error';
    const decision: PersistDecision = isPermissionError(error) ? 'denied' : 'error';
    const msgs = messagesFor(decision, opfsAvailable);
    return {
      decision,
      apiAvailable: true,
      alreadyPersisted: null,
      persistGranted: false,
      durabilityGuarantee: durabilityGuaranteeFor({
        opfsAvailable,
        persistDecision: decision,
      }),
      errorName: name,
      ...msgs,
    };
  }

  if (alreadyPersisted === true) {
    const decision: PersistDecision = 'granted';
    const msgs = messagesFor(decision, opfsAvailable);
    return {
      decision,
      apiAvailable: true,
      alreadyPersisted: true,
      persistGranted: true,
      durabilityGuarantee: durabilityGuaranteeFor({
        opfsAvailable,
        persistDecision: decision,
      }),
      errorName: null,
      ...msgs,
    };
  }

  try {
    const granted = await storage!.persist!();
    const decision: PersistDecision = granted ? 'granted' : 'denied';
    const msgs = messagesFor(decision, opfsAvailable);
    return {
      decision,
      apiAvailable: true,
      alreadyPersisted: alreadyPersisted,
      persistGranted: granted === true,
      durabilityGuarantee: durabilityGuaranteeFor({
        opfsAvailable,
        persistDecision: decision,
      }),
      errorName: null,
      ...msgs,
    };
  } catch (error) {
    const name =
      error && typeof error === 'object' && 'name' in error
        ? String((error as { name?: unknown }).name)
        : 'Error';
    const decision: PersistDecision = isPermissionError(error) ? 'denied' : 'error';
    const msgs = messagesFor(decision, opfsAvailable);
    return {
      decision,
      apiAvailable: true,
      alreadyPersisted,
      persistGranted: false,
      durabilityGuarantee: durabilityGuaranteeFor({
        opfsAvailable,
        persistDecision: decision,
      }),
      errorName: name,
      ...msgs,
    };
  }
}

/** UI/status helpers — never claim absolute permanence. */
export function durabilityLabel(params: {
  readonly locale: 'fa' | 'en';
  readonly guarantee: DurabilityGuarantee;
}): string {
  if (params.locale === 'fa') {
    switch (params.guarantee) {
      case 'browser_persistent_best_effort':
        return 'ذخیره‌سازی پایدار مرورگر (بهترین تلاش)';
      case 'opfs_session_best_effort':
        return 'OPFS نشست‌محور — پایداری تضمین نشده';
      default:
        return 'بدون تضمین پایداری';
    }
  }
  switch (params.guarantee) {
    case 'browser_persistent_best_effort':
      return 'Browser persistent storage (best effort)';
    case 'opfs_session_best_effort':
      return 'Session OPFS — durability not guaranteed';
    default:
      return 'No durability guarantee';
  }
}

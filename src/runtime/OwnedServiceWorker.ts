/**
 * AC-08-011: unregister only AudioCode-owned Service Worker registrations.
 */

export function isOwnedAudiocodeServiceWorker(registration: {
  readonly scope: string;
  readonly active?: { readonly scriptURL?: string } | null;
  readonly installing?: { readonly scriptURL?: string } | null;
  readonly waiting?: { readonly scriptURL?: string } | null;
}): boolean {
  const script =
    registration.active?.scriptURL ||
    registration.waiting?.scriptURL ||
    registration.installing?.scriptURL ||
    '';
  // Ownership is scriptURL-based: only AudioCode's /sw.js (never foreign workers).
  if (!script) return false;
  try {
    const pathname = new URL(script).pathname;
    return pathname === '/sw.js' || pathname.endsWith('/sw.js');
  } catch {
    return script.includes('/sw.js');
  }
}

export async function unregisterOwnedServiceWorkers(
  getRegistrations: () => Promise<
    ReadonlyArray<{
      readonly scope: string;
      readonly unregister: () => Promise<boolean>;
      readonly active?: { readonly scriptURL?: string } | null;
      readonly installing?: { readonly scriptURL?: string } | null;
      readonly waiting?: { readonly scriptURL?: string } | null;
    }>
  >,
): Promise<{ readonly unregistered: number; readonly retained: number }> {
  const regs = await getRegistrations();
  let unregistered = 0;
  let retained = 0;
  for (const reg of regs) {
    if (isOwnedAudiocodeServiceWorker(reg)) {
      await reg.unregister();
      unregistered += 1;
    } else {
      retained += 1;
    }
  }
  return { unregistered, retained };
}

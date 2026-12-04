export type ThemePreference = 'light' | 'dark' | 'system';

export function resolveEffectiveTheme(
  preference: ThemePreference,
  systemDarkOverride?: boolean,
): 'light' | 'dark' {
  if (preference === 'light') return 'light';
  if (preference === 'dark') return 'dark';
  if (typeof systemDarkOverride === 'boolean') {
    return systemDarkOverride ? 'dark' : 'light';
  }
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'dark';
}

export function applyThemeToDocument(effectiveTheme: 'light' | 'dark'): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (effectiveTheme === 'dark') {
    root.classList.add('dark');
    root.dataset.theme = 'dark';
  } else {
    root.classList.remove('dark');
    root.dataset.theme = 'light';
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', effectiveTheme === 'dark' ? '#101720' : '#FAFBFC');
  }
}

export function applyAccessibilityAttributesToDocument(opts: {
  fontScale?: number | 'sm' | 'md' | 'lg';
  motionPreference?: 'system' | 'normal' | 'reduced' | 'full';
  highContrast?: boolean;
  density?: 'comfortable' | 'compact';
}): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (opts.fontScale !== undefined) {
    root.dataset.transcriptFontScale = String(opts.fontScale);
  }
  if (opts.motionPreference) {
    root.dataset.motion = opts.motionPreference;
  }
  if (opts.highContrast !== undefined) {
    root.dataset.highContrast = opts.highContrast ? 'true' : 'false';
  }
  if (opts.density) {
    root.dataset.density = opts.density;
  }
}

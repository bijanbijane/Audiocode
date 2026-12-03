const RTL_CHAR_RE = /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const PERSIAN_OR_ARABIC_RE = /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

export function hasRtlCharacters(text: string): boolean {
  return RTL_CHAR_RE.test(text || '');
}

export function detectContentDirection(
  text: string,
  fallback: 'rtl' | 'ltr' = 'rtl',
): 'rtl' | 'ltr' {
  if (!text || !text.trim()) return fallback;
  if (RTL_CHAR_RE.test(text)) return 'rtl';
  if (/[A-Za-z]/.test(text)) return 'ltr';
  return fallback;
}

export function detectContentLang(text: string): 'fa' | 'en' {
  if (!text) return 'fa';
  return PERSIAN_OR_ARABIC_RE.test(text) ? 'fa' : 'en';
}

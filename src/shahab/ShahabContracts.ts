export interface NormalizedPersianTextResult {
  readonly raw: string;
  readonly normalized: string;
}

const ARABIC_TO_PERSIAN_MAP: Readonly<Record<string, string>> = {
  '\u0643': '\u06a9', // ك -> ک
  '\u064a': '\u06cc', // ي -> ی
  '\u0649': '\u06cc', // ى -> ی
  '\u0629': '\u0647', // ة -> ه
  '\u0623': '\u0627', // أ -> ا
  '\u0625': '\u0627', // إ -> ا
  '\u0624': '\u0648', // ؤ -> و
  '\u0626': '\u06cc', // ئ -> ی
};

export function normalizePersianTextDeterministic(text: string): NormalizedPersianTextResult {
  const raw = typeof text === 'string' ? text : '';
  let out = raw.normalize('NFC');
  out = out.replace(/[\u064b-\u065f\u0670\u0640]/g, ''); // strip diacritics & tatweel
  out = out.replace(/[\u0643\u064a\u0649\u0629\u0623\u0625\u0624\u0626]/g, (ch) => ARABIC_TO_PERSIAN_MAP[ch] ?? ch);
  out = out.replace(/[\u200e\u200f\u202a-\u202e]/g, '');
  out = out.replace(/\s+/g, ' ').trim();
  return { raw, normalized: out };
}

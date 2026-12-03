/**
 * SHAHAB Core — Canonical Persian Utterance Normalizer (Host-Independent)
 *
 * Ensures single-chunk and multi-chunk transcripts apply identical Persian
 * Unicode canonicalization (Arabic Yeh/Kaf -> Persian ی/ک, diacritic removal,
 * ZWNJ spacing hygiene, and whitespace normalization).
 */

const ARABIC_YEH_VARIANTS = /[\u064A\u0649\u06D2\u06CD\u06CE]/g; // ي ى ے ۍ ێ -> ی
const ARABIC_KAF_VARIANTS = /[\u0643\u06AA\u06AB\u06AC\u06AD]/g; // ك ک گ -> ک
const HEH_YEH_VARIANT = /\u06C0/g; // ۀ -> ه‌ی
const ARABIC_DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_INDIC_DIGITS = /[\u0660-\u0669]/g;

export function normalizeCanonicalPersianText(raw: string): string {
  if (!raw) return '';
  let text = raw.normalize('NFC');
  text = text
    .replace(HEH_YEH_VARIANT, '\u0647\u200C\u06CC')
    .replace(ARABIC_YEH_VARIANTS, '\u06CC')
    .replace(ARABIC_KAF_VARIANTS, '\u06A9')
    .replace(ARABIC_DIACRITICS, '')
    .replace(ARABIC_INDIC_DIGITS, (d) => PERSIAN_DIGITS[d.charCodeAt(0) - 0x0660] ?? d);

  // Clean stray zero-width joiners around whitespace/punctuation
  text = text
    .replace(/\u200C{2,}/g, '\u200C')
    .replace(/\s+\u200C/g, ' ')
    .replace(/\u200C\s+/g, ' ')
    .replace(/^[\u200C\u200D\uFEFF]+|[\u200C\u200D\uFEFF]+$/g, '');

  // Collapse runs of whitespace into single spaces
  return text.replace(/\s+/g, ' ').trim();
}

export function normalizeCanonicalPersianUtterance(raw: string): string {
  const base = normalizeCanonicalPersianText(raw);
  if (!base) return '';

  // Canonicalize common detached prefix/suffix ZWNJ boundaries in Persian orthography
  return base
    .replace(/(^|[\s\u200C.!؟،؛:])(می|نمی)\s+(?=[\u0600-\u06FF]{2,})/g, '$1$2\u200C')
    .replace(/(?<=[\u0600-\u06FF]{2,})\s+(ها|های|هایی|تر|ترین|ام|ای|است|ایم|اید|اند)(?=\s|$|[.!؟،؛:])/g, '\u200C$1')
    .replace(/\s+/g, ' ')
    .trim();
}

const PERSIAN_DIGIT_MAP = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

export function normalizePersianText(input: string): string {
  if (!input) return '';
  return input
    .replace(/\u064A/g, '\u06CC') // Arabic Yeh -> Persian Yeh
    .replace(/\u0643/g, '\u06A9') // Arabic Kaf -> Persian Kaf
    .replace(/[\u064B-\u065F\u0670]/g, '') // Strip diacritics
    .replace(/\u200C+/g, '\u200C') // Collapse ZWNJ
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/\s+/g, ' ')
    .trim();
}

export function toPersianDigitsString(input: string | number): string {
  return String(input).replace(/\d/g, (d) => PERSIAN_DIGIT_MAP[Number(d)] ?? d);
}

const REDACTED = '[redacted]';
const ELLIPSIS = '\u2026';
const MIN_PHONE_DIGITS = 7;
const MIN_NAME_CHARS = 2;
const MAX_NAME_CHARS = 200;

const EMAIL = /[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
// A run of digits and separators that is not glued to a letter or digit on either side.
const PHONE_LIKE = /(?<![\p{L}\p{N}])\+?\(?\d[\d\s().-]*\d(?![\p{L}\p{N}])/gu;
// Runs that look long enough for a phone number but are dates or dotted version numbers.
const NOT_A_PHONE = /^(?:\d{4}-\d{2}-\d{2}|\d{1,2}-\d{1,2}-\d{4}|\d{1,2}\/\d{1,2}\/\d{4}|\d+(?:\.\d+){3,})$/;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isPhone(run: string): boolean {
  return run.replace(/\D/g, '').length >= MIN_PHONE_DIGITS && !NOT_A_PHONE.test(run);
}

/**
 * Replaces email addresses, phone-like digit runs (7 or more digits, except dates and dotted version numbers)
 * and each listed name with "[redacted]". Names match case-insensitively as whole words, longest first.
 */
export function redact(text: string, names: readonly string[]): string {
  if (typeof text !== 'string') return '';
  let out = text.replace(EMAIL, REDACTED);
  out = out.replace(PHONE_LIKE, (m) => (isPhone(m) ? REDACTED : m));
  const list = names
    .map((n) => (typeof n === 'string' ? n.trim().slice(0, MAX_NAME_CHARS) : ''))
    .filter((n) => n.length >= MIN_NAME_CHARS)
    .sort((a, b) => b.length - a.length);
  for (const name of list) {
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(name)}(?![\\p{L}\\p{N}])`, 'giu'), REDACTED);
  }
  return out;
}

/** Collapses whitespace and cuts to at most `maxChars` characters, ending with an ellipsis when cut. */
export function excerpt(text: string, maxChars: number): string {
  const flat = (typeof text === 'string' ? text : '').replace(/\s+/g, ' ').trim();
  if (maxChars <= 0) return '';
  if (flat.length <= maxChars) return flat;
  if (maxChars === 1) return ELLIPSIS;
  return `${flat.slice(0, maxChars - 1).trimEnd()}${ELLIPSIS}`;
}

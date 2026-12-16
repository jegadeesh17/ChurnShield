const REDACTED = '[redacted]';
const ELLIPSIS = '\u2026';
const MIN_PHONE_DIGITS = 7;
const MIN_NAME_CHARS = 2;
const MAX_NAME_CHARS = 200;

// The local part and each domain label are length-bounded (64 and 63 characters, the mail standard's limits), so a long
// run of address characters without an "@" costs a fixed amount per position instead of a scan to the end of the text.
const EMAIL = /[A-Za-z0-9._%+'-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63})+/g;
// A run of digits and separators that does not continue a longer digit run. A letter next to the run does not
// stop it being a phone number ("ph5551234").
const PHONE_LIKE = /(?<!\p{N})\+?\(?\d[\d\s().-]*\d/gu;
// Dates, times and v-prefixed dotted version numbers. They are cut out of the text before phone matching, so a digit
// run next to one of them (a date followed by a time or another date) is never merged into it. Years are 19xx or 20xx,
// and a dotted version needs its "v", so "01-23-4567" and "1.555.123.4567" stay phone numbers.
const PROTECTED =
  /(?:(?<!\p{N})(?:(?:19|20)\d{2}-\d{2}-\d{2}|\d{1,2}-\d{1,2}-(?:19|20)\d{2}|\d{1,2}\/\d{1,2}\/(?:19|20)\d{2}|\d{1,2}:\d{2}(?::\d{2})?)(?!\p{N})|(?<![\p{L}\p{N}])[vV]\d+(?:\.\d+){3,}(?![\p{L}\p{N}]))/gu;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function redactPhones(segment: string): string {
  return segment.replace(PHONE_LIKE, (m) => (m.replace(/\D/g, '').length >= MIN_PHONE_DIGITS ? REDACTED : m));
}

/** Redacts phone-like runs in `text`, leaving every date, time and v-prefixed version token as it is. */
function redactPhonesKeepingDates(text: string): string {
  let out = '';
  let last = 0;
  for (const m of text.matchAll(PROTECTED)) {
    out += redactPhones(text.slice(last, m.index)) + m[0];
    last = m.index + m[0].length;
  }
  return out + redactPhones(text.slice(last));
}

/**
 * Replaces email addresses, phone-like digit runs (7 or more digits; dates, times and v-prefixed dotted version numbers stay as they are)
 * and each listed name with "[redacted]". Names match case-insensitively as whole words, longest first.
 */
export function redact(text: string, names: readonly string[]): string {
  if (typeof text !== 'string') return '';
  let out = text.replace(EMAIL, REDACTED);
  out = redactPhonesKeepingDates(out);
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

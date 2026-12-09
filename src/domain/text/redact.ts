const REDACTED = '[redacted]';
const ELLIPSIS = '\u2026';
const MIN_PHONE_DIGITS = 7;
const MAX_NAME_CHARS = 200;

const EMAIL = /[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const PHONE_LIKE = /\+?\d[\d\s().-]{5,}\d/g;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Replaces email addresses, phone-like digit runs (7 or more digits) and each listed name (case-insensitive) with "[redacted]". */
export function redact(text: string, names: readonly string[]): string {
  if (typeof text !== 'string') return '';
  let out = text.replace(EMAIL, REDACTED);
  out = out.replace(PHONE_LIKE, (m) => (m.replace(/\D/g, '').length >= MIN_PHONE_DIGITS ? REDACTED : m));
  const list = names
    .map((n) => (typeof n === 'string' ? n.trim().slice(0, MAX_NAME_CHARS) : ''))
    .filter((n) => n.length > 0)
    .sort((a, b) => b.length - a.length);
  for (const name of list) {
    out = out.replace(new RegExp(escapeRegExp(name), 'gi'), REDACTED);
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

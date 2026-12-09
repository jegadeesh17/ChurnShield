const ISSUE_KEY = /^[A-Z][A-Z0-9_]{0,9}-[1-9]\d{0,8}$/;

export function isIssueKey(s: string): boolean {
  return typeof s === 'string' && ISSUE_KEY.test(s);
}

export interface ParsedKeyList {
  keys: string[];
  invalid: string[];
  duplicates: string[];
  overLimit: string[];
}

/** Splits a comma-separated list. `keys` holds at most `max` unique valid keys in input order. */
export function parseIssueKeyList(csv: string, max: number): ParsedKeyList {
  const result: ParsedKeyList = { keys: [], invalid: [], duplicates: [], overLimit: [] };
  if (typeof csv !== 'string') return result;
  const seen = new Set<string>();
  for (const raw of csv.split(',')) {
    const token = raw.trim();
    if (token === '') continue;
    if (!isIssueKey(token)) {
      result.invalid.push(token);
    } else if (seen.has(token)) {
      result.duplicates.push(token);
    } else {
      seen.add(token);
      if (result.keys.length < max) result.keys.push(token);
      else result.overLimit.push(token);
    }
  }
  return result;
}

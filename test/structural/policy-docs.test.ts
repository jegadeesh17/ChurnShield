import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (relative: string): string => readFileSync(resolve(__dirname, '../..', relative), 'utf8');

const kv = read('src/storage/kv.ts');
const privacy = read('docs/PRIVACY.md');
const terms = read('docs/TERMS.md');

// A placeholder may only be replaced by a real email address or link: removing it without one must fail.
const REAL_CONTACT = /[\w.+-]+@[\w-]+(\.[\w-]+)+|https:\/\/\S+/;

/** Every stored key the code defines: the `*_KEY` constants, and the claim-key prefix (its full key has a suffix). */
function definedKeys(): string[] {
  const keys: string[] = [];
  for (const m of kv.matchAll(/export const (\w+_(?:KEY|PREFIX)) = '([^']+)';/g)) keys.push(m[2]);
  return keys.sort();
}

/** The first backticked token of each row in the privacy policy's storage table, cut at any `<placeholder>`. */
function documentedKeys(): string[] {
  const section = privacy.slice(privacy.indexOf('## What the app stores'), privacy.indexOf('## What leaves Atlassian'));
  const keys: string[] = [];
  for (const line of section.split(/\r?\n/)) {
    const m = /^\| `([^`]+)`/.exec(line);
    if (m) keys.push(m[1].replace(/<.*$/, ''));
  }
  return keys.sort();
}

describe('privacy policy matches the stored keys', () => {
  it('defines at least the four known keys and the claim prefix', () => {
    expect(definedKeys()).toHaveLength(5);
  });

  it('lists exactly the keys src/storage/kv.ts defines', () => {
    expect(documentedKeys()).toEqual(definedKeys());
  });

  it('has a last updated date', () => {
    expect(privacy).toMatch(/^Last updated: \d{4}-\d{2}-\d{2}$/m);
    expect(terms).toMatch(/^Last updated: \d{4}-\d{2}-\d{2}$/m);
  });
});

describe('policy documents are public-safe', () => {
  it.each([
    ['docs/PRIVACY.md', privacy],
    ['docs/TERMS.md', terms],
  ])('%s mentions no task ids, agents or workflow terms', (_name, text) => {
    expect(text).not.toMatch(/\b[A-Z]\d-TASK-\d+\b/);
    expect(text).not.toMatch(/\b(sub-?agent|milestone|attempt \d)\b/i);
  });
});

describe('contact placeholders', () => {
  it.each([
    ['docs/PRIVACY.md', privacy],
    ['docs/TERMS.md', terms],
  ])('%s keeps SUPPORT_CONTACT_PENDING until a real email or link replaces it', (_name, text) => {
    const hasPlaceholder = text.includes('SUPPORT_CONTACT_PENDING');
    const hasRealContact = REAL_CONTACT.test(text);
    expect(hasPlaceholder || hasRealContact).toBe(true);
  });

  it('keeps GOVERNING_LAW_PENDING in the terms until a governing law is named', () => {
    const section = terms.slice(terms.indexOf('## Governing law'), terms.indexOf('## Contact'));
    expect(section.includes('GOVERNING_LAW_PENDING') || /governed by/i.test(section)).toBe(true);
  });
});

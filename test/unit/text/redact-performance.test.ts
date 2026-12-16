import { describe, expect, it } from 'vitest';
import { redact } from '../../../src/domain/text';

/** Runs `fn` on the real clock and returns how many milliseconds it took. */
function timed(fn: () => void): number {
  const start = performance.now();
  fn();
  return performance.now() - start;
}

const BUDGET_MS = 500;
const base64Like = (length: number): string => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  let seed = 12345;
  while (out.length < length) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    out += alphabet[seed % alphabet.length];
  }
  return out;
};

describe('AC-89: redaction stays fast on very long text', () => {
  it('handles 50,000 letters in a row with no email address', () => {
    const text = 'A'.repeat(50_000);
    let out = '';
    expect(timed(() => (out = redact(text, ['Acme'])))).toBeLessThan(BUDGET_MS);
    expect(out).toBe(text);
  });

  it('handles 50,000 characters of base64-like text', () => {
    const text = base64Like(50_000);
    expect(timed(() => redact(text, []))).toBeLessThan(BUDGET_MS);
  });

  it('handles 50,000 characters of "1-1-1-" with no end', () => {
    const text = '1-'.repeat(25_000);
    expect(timed(() => redact(text, []))).toBeLessThan(BUDGET_MS);
  });

  it('handles 50,000 characters of dots and letters before an at sign that never gets a domain', () => {
    const text = `${'a.'.repeat(25_000)}@`;
    expect(timed(() => redact(text, []))).toBeLessThan(BUDGET_MS);
  });

  it('handles an email address with a very long run of domain labels', () => {
    const text = `x@${'a.'.repeat(25_000)}a`;
    let out = '';
    expect(timed(() => (out = redact(text, [])))).toBeLessThan(BUDGET_MS);
    expect(out).toBe('[redacted]');
  });
});

describe('AC-89: email addresses are still redacted', () => {
  it.each([
    ['jane@acme.example', '[redacted]'],
    ["first.o'neil+tag@example.co.uk", '[redacted]'],
    ['Mail jane.doe@sub.acme.example now', 'Mail [redacted] now'],
    ['a_b%c-d@x-y.io, b@c.de', '[redacted], [redacted]'],
  ])('redacts %s', (text, expected) => {
    expect(redact(text, [])).toBe(expected);
  });

  it('leaves text with an at sign but no domain unchanged', () => {
    expect(redact('meet @ noon, or user@localhost', [])).toBe('meet @ noon, or user@localhost');
  });

  it('removes the at sign and domain of an address whose local part is longer than 64 characters', () => {
    const out = redact(`${'a'.repeat(100)}@acme.example`, []);
    expect(out).not.toContain('@');
    expect(out).not.toContain('acme.example');
  });
});

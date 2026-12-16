import { describe, expect, it } from 'vitest';
import { redact } from '../../../src/domain/text';

describe('AC-90: phone-like numbers, dates and versions', () => {
  it.each([
    '2026-12-16',
    '16/12/2026',
    '12-16-2026',
    'v10.2.3.4567',
    '10.2.3.4567',
    'version 2.30.0',
    'build 1.2.3.45678',
    'ticket ITS-6338',
    'Shipped on 2026-12-16, then v10.2.3.4567 on 16/12/2026.',
  ])('leaves %j unchanged', (text) => {
    expect(redact(text, [])).toBe(text);
  });

  it.each([
    ['+1 (555) 123-4567', '[redacted]'],
    ['call 555 123 4567 now', 'call [redacted] now'],
    ['+44 20 7946 0958', '[redacted]'],
    ['0049-30-1234567', '[redacted]'],
    ['(555) 123-4567.', '[redacted].'],
    ['ring +1 (555) 123-4567 or 555.123.4567', 'ring [redacted] or [redacted]'],
  ])('redacts the phone number in %j', (text, expected) => {
    expect(redact(text, [])).toBe(expected);
  });

  it('does not redact a digit run glued to letters', () => {
    expect(redact('id abc5551234567', [])).toBe('id abc5551234567');
    expect(redact('id 5551234567xyz', [])).toBe('id 5551234567xyz');
  });
});

describe('AC-89: email addresses', () => {
  it.each([
    ["first.o'neil+tag@example.co.uk", '[redacted]'],
    ['mail jo.doe@Example.com please', 'mail [redacted] please'],
  ])('redacts %j', (text, expected) => {
    expect(redact(text, [])).toBe(expected);
  });
});

describe('AC-91: names as whole words', () => {
  it('replaces a name case-insensitively with its possessive and punctuation, but not inside a longer word', () => {
    expect(redact('Acme reported', ['Acme'])).toBe('[redacted] reported');
    expect(redact("ACME's team", ['Acme'])).toBe("[redacted]'s team");
    expect(redact('acme alone', ['Acme'])).toBe('[redacted] alone');
    expect(redact('Acmeville', ['Acme'])).toBe('Acmeville');
    expect(redact('NotAcme and Acme2', ['Acme'])).toBe('NotAcme and Acme2');
  });

  it('replaces names with regex characters literally and never throws', () => {
    expect(redact('C++ Corp wrote in', ['C++ Corp'])).toBe('[redacted] wrote in');
    expect(redact('A.B. (UK) wrote; AxB (UK) did not', ['A.B. (UK)'])).toBe('[redacted] wrote; AxB (UK) did not');
    expect(redact('see A.C.M.E (UK) [demo] now', ['A.C.M.E (UK) [demo]'])).toBe('see [redacted] now');
    expect(() => redact('x', ['(', '[', '\\', '*', '+?', '$^'])).not.toThrow();
  });

  it('respects Unicode boundaries for non-Latin names', () => {
    expect(redact('Müller GmbH meldet', ['Müller GmbH'])).toBe('[redacted] meldet');
    expect(redact('müller gmbh meldet', ['Müller GmbH'])).toBe('[redacted] meldet');
    expect(redact('東京商事が報告', ['東京商事'])).toBe('東京商事が報告'); // glued to following letters
    expect(redact('東京商事 が報告', ['東京商事'])).toBe('[redacted] が報告');
    expect(redact('Der Ölwerk meldet, Ölwerke nicht', ['Ölwerk'])).toBe('Der [redacted] meldet, Ölwerke nicht');
  });

  it('replaces a longer name before a shorter overlapping one', () => {
    expect(redact('Acme Analytics and Acme', ['Acme', 'Acme Analytics'])).toBe('[redacted] and [redacted]');
  });

  it('ignores empty, whitespace-only and one-character names', () => {
    expect(redact('a.b and x and axb', ['', '   ', 'x', ' a.b '])).toBe('[redacted] and x and axb');
  });

  it('returns an empty string for non-string input', () => {
    expect(redact(undefined as unknown as string, ['Acme'])).toBe('');
    expect(redact(42 as unknown as string, [])).toBe('');
  });
});

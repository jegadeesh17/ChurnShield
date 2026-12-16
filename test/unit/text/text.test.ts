import { describe, expect, it } from 'vitest';
import {
  adfToPlainText,
  excerpt,
  extractSearchTerms,
  isIssueKey,
  parseIssueKeyList,
  redact,
} from '../../../src/domain/text';

describe('isIssueKey', () => {
  it('accepts well-formed keys', () => {
    for (const k of ['PLAT-1', 'A-12', 'ITS_2-999999999', 'ABCDEFGHIJ-5']) expect(isIssueKey(k)).toBe(true);
  });
  it('rejects malformed keys', () => {
    for (const k of ['', 'plat-1', 'PLAT-0', 'PLAT-01', '1PLAT-1', 'PLAT-1000000000', 'PLAT 1', 'ABCDEFGHIJK-1', 'A-1; DROP', 'A-1\n'])
      expect(isIssueKey(k)).toBe(false);
  });
});

describe('parseIssueKeyList', () => {
  it('reports duplicates, invalid keys and keys over the limit', () => {
    const r = parseIssueKeyList('A-1, A-1, bad, B-2, C-3, D-4', 2);
    expect(r.keys).toEqual(['A-1', 'B-2']);
    expect(r.duplicates).toEqual(['A-1']);
    expect(r.invalid).toEqual(['bad']);
    expect(r.overLimit).toEqual(['C-3', 'D-4']);
  });
  it('ignores empty tokens and handles an empty string', () => {
    expect(parseIssueKeyList('', 10)).toEqual({ keys: [], invalid: [], duplicates: [], overLimit: [] });
    expect(parseIssueKeyList(' , A-1 ,, ', 10).keys).toEqual(['A-1']);
  });
});

describe('extractSearchTerms', () => {
  it('puts bug-summary terms first and removes stop words', () => {
    const t = extractSearchTerms('SSO sign-in fails with a redirect loop', 'login, locked out');
    expect(t).toEqual(['sso', 'sign-in', 'fails', 'redirect', 'loop', 'login', 'locked out']);
  });
  it('keeps at most 8 terms', () => {
    const t = extractSearchTerms('alpha bravo charlie delta echo foxtrot golf hotel india juliet', 'kilo');
    expect(t).toHaveLength(8);
    expect(t[0]).toBe('alpha');
  });
  it('lowercases, de-duplicates and enforces 2 to 30 characters', () => {
    const t = extractSearchTerms('Login x', `LOGIN, ${'z'.repeat(31)}, ${'y'.repeat(30)}, q`);
    expect(t).toEqual(['login', 'y'.repeat(30)]);
  });
  it('lets no quote, backslash or JQL operator character survive', () => {
    const t = extractSearchTerms('', '" OR project = X, a\\b, c" ) ORDER BY created, d~e*f?');
    for (const term of t) expect(term).toMatch(/^[a-z0-9][a-z0-9 -]*$/);
    expect(t.join('|')).not.toMatch(/["\\=~*?()]/);
    expect(t).toContain('project x');
  });
  it('drops terms made only of stop words or hyphens and handles undefined', () => {
    expect(extractSearchTerms('the of a', ' - , and ,--')).toEqual([]);
    expect(extractSearchTerms('Crash', undefined)).toEqual(['crash']);
  });
  it('is deterministic', () => {
    expect(extractSearchTerms('Login loop', 'sso')).toEqual(extractSearchTerms('Login loop', 'sso'));
  });
});

describe('adfToPlainText', () => {
  it('joins paragraphs, hard breaks and lists', () => {
    const adf = {
      type: 'doc', version: 1,
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Hello' }, { type: 'hardBreak' }, { type: 'text', text: 'world' }] },
        { type: 'bulletList', content: [
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] },
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'two' }] }] },
        ] },
      ],
    };
    expect(adfToPlainText(adf)).toBe('Hello\nworld\none\ntwo');
  });
  it('reads unknown nodes through their children and never throws on bad input', () => {
    expect(adfToPlainText({ type: 'mystery', content: [{ type: 'text', text: 'kept' }, { type: 'emoji', attrs: {} }] })).toBe('kept');
    for (const bad of [null, undefined, 42, [], {}, { content: 'x' }, { type: 'doc', content: [null, 3, 'x'] }])
      expect(() => adfToPlainText(bad)).not.toThrow();
    expect(adfToPlainText(null)).toBe('');
  });
  it('returns an empty string for malformed ADF without needing a catch', () => {
    for (const bad of [null, undefined, 42, true, {}, [], { type: 'doc' }, { type: 'doc', content: 'x' }, { type: 'paragraph', content: null }])
      expect(adfToPlainText(bad)).toBe('');
    expect(adfToPlainText('plain text')).toBe('plain text');
    expect(adfToPlainText({ type: 'doc', content: [null, 3, 'x', { type: 'paragraph', content: [{ type: 'text', text: 7 }] }] })).toBe('');
  });
  it('stops at a depth limit instead of overflowing the stack', () => {
    let node: unknown = { type: 'text', text: 'deep' };
    for (let i = 0; i < 5000; i++) node = { type: 'mystery', content: [node] };
    expect(() => adfToPlainText(node)).not.toThrow();
  });
});

describe('redact', () => {
  it('replaces emails and long digit runs', () => {
    expect(redact('Mail jo.doe+x@Example.com or call +1 (555) 123-4567 now', [])).toBe('Mail [redacted] or call [redacted] now');
  });
  it('keeps short numbers such as ids and versions', () => {
    expect(redact('Ticket 12345 on version 2.4.1 at 10:30', [])).toBe('Ticket 12345 on version 2.4.1 at 10:30');
  });
  it('replaces listed names case-insensitively, longest first', () => {
    expect(redact('ACME analytics [demo] and Acme asked', ['Acme', 'Acme Analytics [demo]'])).toBe('[redacted] and [redacted] asked');
  });
  it('ignores blank names and treats names literally', () => {
    expect(redact('a.b and axb', ['', '  ', 'a.b'])).toBe('[redacted] and axb');
  });
});

describe('excerpt', () => {
  it('collapses whitespace and keeps short text whole', () => {
    expect(excerpt('  a \n\n b  ', 300)).toBe('a b');
  });
  it('cuts to the limit with an ellipsis', () => {
    const e = excerpt('x'.repeat(400), 300);
    expect(e).toHaveLength(300);
    expect(e.endsWith('…')).toBe(true);
  });
});

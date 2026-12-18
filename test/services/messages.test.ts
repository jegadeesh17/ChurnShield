import { describe, expect, it } from 'vitest';
import { MESSAGES, REQUIRES_JSM, messageFor } from '../../src/shared/messages';
import type { ErrorCode } from '../../src/shared/log';

const codes = Object.keys(MESSAGES) as ErrorCode[];

describe('fixed messages', () => {
  it('has a non-empty message for every error code', () => {
    expect(codes.length).toBeGreaterThan(0);
    for (const code of codes) expect(messageFor(code).trim().length).toBeGreaterThan(0);
  });

  it('never contains braces, links, at-signs or exception-like text', () => {
    for (const code of codes) {
      const m = messageFor(code);
      expect(m).not.toMatch(/[{}@]/);
      expect(m.toLowerCase()).not.toContain('http');
      expect(m).not.toMatch(/Error:|at \w+\.|stack|undefined|\[object/i);
    }
  });

  it('uses the exact texts from the architecture', () => {
    expect(REQUIRES_JSM).toBe('ChurnShield needs Jira Service Management, and your account needs access to it.');
    expect(messageFor('jsm-missing')).toBe('ChurnShield needs Jira Service Management, and your account needs access to it.');
    expect(messageFor('not-engineering')).toBe('ChurnShield analyses engineering work items.');
    expect(messageFor('not-visible')).toBe('You cannot view this work item.');
    expect(messageFor('transient')).toBe('Could not load customer requests. Try again.');
    expect(messageFor('not-admin')).toBe('Only Jira administrators can manage demo data.');
  });

  it('accepts only error codes, not free text', () => {
    // @ts-expect-error free text is not an ErrorCode
    expect(() => messageFor('some free text with a@b.com')).not.toThrow();
  });
});

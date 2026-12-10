import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const doc = readFileSync(resolve(__dirname, '../../docs/TESTING.md'), 'utf8');

describe('testing instructions', () => {
  it('starts with the requirement line (AC-52)', () => {
    expect(doc.split(/\r?\n/)[0]).toBe('Requires Jira Service Management and Rovo');
  });

  it.each([
    '**Critical**',
    '**Priority mismatch**',
    '**6**',
    '**Low**',
    '**3**',
    '**1**',
    '**10**',
    '**4**',
  ])('quotes the expected seeded value %s (AC-53)', (value) => {
    expect(doc).toContain(value);
  });

  it('describes SLA counts as observed on the demo data page (AC-53)', () => {
    expect(doc).toContain('Observed SLA states');
  });

  it.each(['collapsed', 'Rovo chat', 'View app actions', 'Get Started', 'Confirm selected'])(
    'covers the platform quirk or step %s (AC-54)',
    (phrase) => {
      expect(doc).toContain(phrase);
    },
  );

  it('has an install link or its placeholder', () => {
    expect(doc).toMatch(/Open the install link: \S+/);
  });
});

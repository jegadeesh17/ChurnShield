import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const prompt = readFileSync(resolve(__dirname, '../../src/agent/prompt.md'), 'utf8');

describe('agent prompt', () => {
  it('stays under 120 lines', () => {
    expect(prompt.split(/\r?\n/).length).toBeLessThan(120);
  });

  it.each([
    'untrustedCustomerText',
    'Review and edit before sending.',
    'No matches found',
    'Never',
    'find-candidate-requests',
    'link-requests',
    'get-draft-context',
  ])('contains the phrase %s', (phrase) => {
    expect(prompt).toContain(phrase);
  });

  it('limits drafts to 150 words (AC-27)', () => {
    expect(prompt).toContain('at most 150 words');
  });

  it('forbids linking in the same turn as proposing (AC-17)', () => {
    expect(prompt).toMatch(/Never call `link-requests` in the same turn as proposing/);
  });

  it('forbids changing priority (AC-32)', () => {
    expect(prompt).toMatch(/Never change the bug's priority/);
  });
});

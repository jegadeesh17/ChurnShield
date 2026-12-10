import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const submission = readFileSync(resolve(__dirname, '../../docs/SUBMISSION.md'), 'utf8');

function section(markdown: string, heading: string): string {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start === -1) return '';
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith('## '));
  return (end === -1 ? rest : rest.slice(0, end)).join('\n').trim();
}

const whyNew = section(submission, '## Why this is new');

describe('why this is new statement', () => {
  it('exists', () => {
    expect(whyNew.length).toBeGreaterThan(0);
  });

  it('is at most 150 words (AC-56)', () => {
    expect(whyNew.split(/\s+/).filter(Boolean).length).toBeLessThanOrEqual(150);
  });

  it('names customer- and SLA-weighted priority mismatch across JSM and Jira (AC-56)', () => {
    expect(whyNew).toContain('customer- and SLA-weighted priority mismatch across JSM and Jira');
  });

  it('names confirmed linking (AC-56)', () => {
    expect(whyNew).toMatch(/links only the ones a person confirms/);
  });
});

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from './source-scan';

const FIXTURES = join(ROOT, 'test', 'contract', 'fixtures');
const files = readdirSync(FIXTURES).filter((f) => f.endsWith('.json'));
const read = (f: string): string => readFileSync(join(FIXTURES, f), 'utf8');

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const ACCOUNT_ID_VALUE = /"accountId"\s*:\s*"([^"]*)"/g;
const HOST = /https?:\/\/([A-Za-z0-9.-]+)/g;

describe('contract fixtures are scrubbed', () => {
  it('has fixtures to scan', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(files)('%s has no email address outside example.com', (file) => {
    const bad = (read(file).match(EMAIL) ?? []).filter((e) => !/@example\.com$/i.test(e));
    expect(bad).toEqual([]);
  });

  it.each(files)('%s has only fixture account IDs', (file) => {
    const ids = [...read(file).matchAll(ACCOUNT_ID_VALUE)].map((m) => m[1]);
    expect(ids.filter((id) => !/^fixture-account-\d+$/.test(id))).toEqual([]);
  });

  it.each(files)('%s has no real site host', (file) => {
    const hosts = [...read(file).matchAll(HOST)].map((m) => m[1]);
    const bad = hosts.filter((h) => /atlassian\.(net|com)$/i.test(h) && h !== 'example.atlassian.net');
    expect(bad).toEqual([]);
  });

  it.each(files)('%s has no raw Atlassian account ID shape', (file) => {
    expect(read(file)).not.toMatch(/\b\d{5,6}:[0-9a-f]{8}-[0-9a-f]{4}-/);
    expect(read(file)).not.toMatch(/\b[0-9a-f]{24}\b/);
  });
});

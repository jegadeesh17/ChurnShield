import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TRUNCATED_NOTE } from '../../src/frontend/view-model';
import { SEED_MARKERS_REJECTED, seedOrganizationExists, seedProjectNotVisible } from '../../src/shared/messages';

const read = (relative: string): string => readFileSync(resolve(__dirname, '../..', relative), 'utf8');

const doc = read('docs/TESTING.md');
const submission = read('docs/SUBMISSION.md');
const readme = read('README.md');
const script = read('docs/DEMO_VIDEO_SCRIPT.md');

// A placeholder may only be replaced by a real link: removing it without one must fail.
const REAL_INSTALL_LINK = /https:\/\/developer\.atlassian\.com\/console\/install\/\S+/;
const REAL_GET_STARTED_LINK = /https:\/\/[\w.-]+\.atlassian\.net\/jira\/settings\/apps\/get-started\/[0-9a-f-]{36}\/[0-9a-f-]{36}/;

describe('testing instructions', () => {
  it('starts with the requirement line (AC-52)', () => {
    expect(doc.split(/\r?\n/)[0]).toBe('Requires Jira Service Management and Rovo');
  });

  it('has a step 0 for adding Jira Service Management and agent access (AC-52)', () => {
    expect(doc).toMatch(/^## 0\. /m);
    const step0 = doc.slice(doc.indexOf('## 0. '), doc.indexOf('## 1. '));
    expect(step0).toContain('Jira Service Management');
    expect(step0).toContain('**Free**');
    expect(step0).toContain('agent');
    expect(step0).toContain('ChurnShield needs Jira Service Management, and your account needs access to it');
  });

  it.each([
    '**Critical**',
    '**Priority mismatch**',
    '**5**',
    '**Low**',
    '**4**',
    '**1**',
    '**No linked customer requests**',
    '**Customer requests** (8 keys: the 5 matching requests and the 3 unrelated ones)',
    'Why Critical: 5 open requests × 1 + 4 organizations × 2 = 13 (Critical is 12 or more).',
    'Jira priority Low suggests Low impact; customer impact is Critical.',
  ])('quotes the expected seeded value %s (AC-53)', (value) => {
    expect(doc).toContain(value);
  });

  it('quotes the load time as 1–2 minutes (AC-53)', () => {
    expect(doc).toContain('1–2 minutes');
    expect(doc).not.toMatch(/\b51 seconds?\b|\b5[23] and 63\b/);
  });

  it.each([
    '**6**',
    '**10**',
    '**3**',
    'Linked requests** (6)',
    'Unlinked requests** (7)',
    '6 linked',
    '7 unlinked',
    '6 open',
    '10 open',
    '3 organizations',
    '13 customer requests',
    'four planted matches',
    'all four',
  ])('no longer contains the old figure %s (AC-53)', (old) => {
    expect(doc).not.toContain(old);
  });

  it('describes SLA counts as observed on the demo data page (AC-53)', () => {
    expect(doc).toContain('Observed SLA states');
  });

  it('has the agent note (AC-53)', () => {
    expect(doc).toContain(
      'Usually the five planted requests; it may also list similar requests from your site; link only the demo ones',
    );
  });

  it.each(['collapsed', 'Rovo chat', 'View app actions', 'Get Started', 'Confirm selected'])(
    'covers the platform quirk or step %s (AC-54)',
    (phrase) => {
      expect(doc).toContain(phrase);
    },
  );

  it.each([
    'best with English default priority names',
    'Allow access',
    'open the ChurnShield panel once',
    'SLA not visible to you',
  ])('covers the evaluator-site note %s', (phrase) => {
    expect(doc.toLowerCase()).toContain(phrase.toLowerCase());
  });

  it('has an install link or its placeholder', () => {
    expect(doc).toMatch(/Open the install link: \S+/);
  });
});

describe('release placeholders stay until a real link replaces them', () => {
  it.each([
    ['docs/TESTING.md', doc],
    ['docs/SUBMISSION.md', submission],
    ['README.md', readme],
  ])('%s has the install link or INSTALL_LINK_PENDING', (_name, text) => {
    expect(text.includes('INSTALL_LINK_PENDING') || REAL_INSTALL_LINK.test(text)).toBe(true);
  });

  it.each([
    ['docs/TESTING.md', doc],
    ['docs/SUBMISSION.md', submission],
    ['README.md', readme],
  ])('%s has the Get Started link or GET_STARTED_URL_PENDING', (_name, text) => {
    expect(text.includes('GET_STARTED_URL_PENDING') || REAL_GET_STARTED_LINK.test(text)).toBe(true);
  });

  it('shows the Get Started link form with the app id in the testing guide', () => {
    expect(doc).toContain('/jira/settings/apps/get-started/96100143-14bf-4b07-80fd-f5fe4ddc2d92/<environmentId>');
  });

  it('the placeholder check rejects a document with neither the placeholder nor a real link', () => {
    const stripped = doc.replaceAll('GET_STARTED_URL_PENDING', '').replaceAll('INSTALL_LINK_PENDING', '');
    expect(stripped.includes('INSTALL_LINK_PENDING') || REAL_INSTALL_LINK.test(stripped)).toBe(false);
    expect(stripped.includes('GET_STARTED_URL_PENDING') || REAL_GET_STARTED_LINK.test(stripped)).toBe(false);
  });
});

describe('submission text and other judge documents (AC-53)', () => {
  it('quote the new figures and load time', () => {
    for (const text of [submission, readme]) {
      expect(text).toContain('1–2 minutes');
    }
    expect(submission).toContain('Requires Jira Service Management and Rovo');
    expect(submission).toContain('No linked customer requests');
    expect(submission).toContain('5 open linked requests, 4 customer organizations plus 1 request with no organization');
    expect(submission).toContain('Why Critical: 5 open requests × 1 + 4 organizations × 2 = 13 (Critical is 12 or more).');
    expect(submission).toContain(
      'Usually the five planted requests; it may also list similar requests from your site; link only the demo ones.',
    );
  });

  it.each(['6 linked', '7 unlinked', '3 customer organizations', '10 open', '13 customer requests', '51 seconds'])(
    'no longer contain the old figure %s',
    (old) => {
      for (const text of [doc, submission, readme, script]) {
        expect(text).not.toContain(old);
      }
    },
  );
});

describe('demo video script (AC-55)', () => {
  it('opens on the empty panel before the agent', () => {
    const firstScene = script.slice(script.indexOf('| 1 |'), script.indexOf('| 2 |'));
    expect(firstScene).toContain('No linked customer requests');
    expect(firstScene).toContain('Find hidden matches');
    expect(script).toContain('priority is Low');
    expect(script).toContain('Why Critical');
  });

  it('totals under five minutes', () => {
    const totalSeconds = /Total ([\d.]+) s = (\d+):(\d+)/.exec(script);
    expect(totalSeconds).not.toBeNull();
    const seconds = Number(totalSeconds![1]);
    expect(seconds).toBeLessThan(300);
    expect(Number(totalSeconds![2]) * 60 + Number(totalSeconds![3])).toBe(Math.round(seconds));
  });

  it('timing table adds up to the stated total', () => {
    const rows = script.split(/\r?\n/).filter((line) => /^\| \d \|/.test(line));
    expect(rows.length).toBeGreaterThan(0);
    let words = 0;
    let pauses = 0;
    let seconds = 0;
    for (const row of rows) {
      const cells = row.split('|').map((c) => c.trim());
      seconds += Number(cells[3]!.replace(' s', ''));
      words += Number(cells[5]);
      pauses += Number(/^(\d+) s/.exec(cells[6]!)![1]);
    }
    const stated = /Total narration (\d+) words = ([\d.]+) s\. Total pauses (\d+) s\. Total ([\d.]+) s/.exec(script)!;
    expect(words).toBe(Number(stated[1]));
    expect(pauses).toBe(Number(stated[3]));
    expect(Math.abs(seconds - Number(stated[4]))).toBeLessThan(1);
    expect(Math.abs((words / 140) * 60 + pauses - Number(stated[4]))).toBeLessThan(0.1);
  });
});

describe('testing instructions quote the messages a test site may meet (AC-75, AC-81, AC-82, AC-88)', () => {
  it('lists the organization-exists, markers-rejected, project-not-visible and truncation texts word for word', () => {
    expect(doc).toContain('## Messages you may see');
    expect(doc).toContain(seedOrganizationExists('<name>'));
    expect(doc).toContain(SEED_MARKERS_REJECTED);
    expect(doc).toContain(seedProjectNotVisible('<KEY>'));
    expect(doc).toContain(TRUNCATED_NOTE);
  });

  it('describes the optional SLA-not-visible segment of the observed SLA line (AC-74)', () => {
    expect(doc).toContain('", N SLA not visible"');
  });
});

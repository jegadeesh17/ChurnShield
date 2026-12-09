import { describe, expect, it, vi } from 'vitest';
import { InMemoryJiraJsm, type FakeData, type FakeIssue } from '../../src/adapters/fake/jira-jsm-fake';
import { ApiError, TransientApiError } from '../../src/ports/jira-jsm';
import { createCandidateService } from '../../src/services/candidate-service';
import { messageFor } from '../../src/shared/messages';

const projects: FakeData['projects'] = [
  { key: 'ENG', name: 'Engineering', type: 'software' },
  { key: 'SUP', name: 'Support', type: 'service_desk', serviceDeskId: '1' },
  { key: 'HLP', name: 'Help', type: 'service_desk', serviceDeskId: '2' },
];
const bug: FakeIssue = {
  key: 'ENG-1',
  projectKey: 'ENG',
  summary: 'SSO sign-in fails with a redirect loop',
  priorityName: 'Low',
};
const req = (n: number, extra: Partial<FakeIssue> = {}): FakeIssue => ({
  key: `SUP-${n}`,
  projectKey: 'SUP',
  summary: `Printer question ${n}`,
  ...extra,
});
const DAY = 86_400_000;
const make = (issues: FakeIssue[], links: FakeData['links'] = [], extra: Partial<FakeData> = {}) => {
  const port = new InMemoryJiraJsm({ projects, issues: [bug, ...issues], links, ...extra });
  return { port, service: createCandidateService({ port }) };
};

describe('guards', () => {
  it('returns invalid-input for a malformed bug key without calling the port', async () => {
    const { port, service } = make([]);
    const out = await service.find({ bugKey: 'not a key" OR 1=1' });
    expect(out).toEqual({ status: 'invalid-input', message: messageFor('invalid-input'), candidates: [] });
    expect(port.callLog).toEqual([]);
  });
  it('AC-42: returns jsm-missing when Jira Service Management is missing', async () => {
    const { port, service } = make([], [], { jsmAvailable: false });
    const out = await service.find({ bugKey: 'ENG-1' });
    expect(out.status).toBe('jsm-missing');
    expect(out.message).toBe(messageFor('jsm-missing'));
    expect(port.callLog).toEqual(['getJsmStatus']);
  });
  it('returns not-visible and no data for a bug the user cannot view', async () => {
    const { service } = make([req(1)], [], { invisibleKeys: ['ENG-1'] });
    const out = await service.find({ bugKey: 'ENG-1' });
    expect(out).toEqual({ status: 'not-visible', message: messageFor('not-visible'), candidates: [] });
  });
  it('returns invalid-input for a work item in a service project', async () => {
    const { service } = make([req(1)]);
    const out = await service.find({ bugKey: 'SUP-1' });
    expect(out.status).toBe('invalid-input');
    expect(out.message).toBe(messageFor('not-engineering'));
    expect(out.candidates).toEqual([]);
  });
  it('returns a retryable error with a fixed message on a transient failure', async () => {
    const { port, service } = make([req(1)]);
    port.failNext('searchRequests', new TransientApiError('secret body from jira'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const out = await service.find({ bugKey: 'ENG-1' });
    expect(out).toEqual({ status: 'error', message: messageFor('transient'), candidates: [] });
    vi.restoreAllMocks();
  });
  it('returns an error with a fixed message on another API failure', async () => {
    const { port, service } = make([]);
    port.failNext('listServiceDesks', new ApiError(400, 'body'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const out = await service.find({ bugKey: 'ENG-1' });
    expect(out.status).toBe('error');
    expect(out.message).toBe(messageFor('api-error'));
    vi.restoreAllMocks();
  });
});

describe('candidates', () => {
  it('AC-14: excludes the bug, linked requests (any type) and resolved or invisible requests', async () => {
    const { service } = make(
      [
        req(1, { summary: 'Sign-in redirect loop' }),
        req(2, { summary: 'Sign-in redirect loop again' }),
        req(3, { summary: 'Sign-in redirect loop done', statusCategory: 'done', statusName: 'Done' }),
        req(4, { summary: 'Sign-in redirect loop hidden' }),
        req(5, { summary: 'Sign-in redirect loop open' }),
      ],
      [{ from: 'SUP-2', to: 'ENG-1', type: 'Blocks' }],
      { invisibleKeys: ['SUP-4'] },
    );
    const out = await service.find({ bugKey: 'ENG-1' });
    expect(out.status).toBe('ok');
    expect(out.candidates.map((c) => c.key).sort()).toEqual(['SUP-1', 'SUP-5']);
  });

  it('de-duplicates a request found by both passes and labels how it matched', async () => {
    const { service } = make([
      req(1, { summary: 'Sign-in redirect loop' }),
      req(2, { summary: 'Printer jam' }),
    ]);
    const out = await service.find({ bugKey: 'ENG-1' });
    expect(out.candidates.map((c) => [c.key, c.matchedBy])).toEqual([
      ['SUP-1', 'terms'],
      ['SUP-2', 'recent'],
    ]);
  });

  it('AC-15: reports what was searched, with agent terms normalised after the summary terms', async () => {
    const { service } = make([req(1, { summary: 'Locked out' })]);
    const out = await service.find({ bugKey: 'ENG-1', searchTerms: 'Locked OUT, sign in; DROP' });
    expect(out.searched).toMatchObject({
      serviceProjects: ['HLP', 'SUP'],
      statusFilter: 'not Done',
      createdWithinDays: 90,
      limit: 20,
      recentFill: true,
    });
    const terms = out.searched?.terms ?? [];
    expect(terms.slice(0, 3)).toEqual(['sso', 'sign-in', 'fails']);
    expect(terms).toContain('locked out');
    for (const t of terms) expect(t).toMatch(/^[a-z0-9][a-z0-9 -]*$/);
    expect(terms.length).toBeLessThanOrEqual(8);
  });

  it('AC-15: returns at most 20 candidates, the terms pass first and then the most recent', async () => {
    const issues: FakeIssue[] = [];
    for (let n = 1; n <= 30; n++) {
      issues.push(
        req(n, {
          summary: n <= 3 ? 'Redirect loop at sign-in' : `Printer ${n}`,
          created: new Date(Date.UTC(2026, 11, 15, 9, 0, 0) - n * 60_000).toISOString(),
        }),
      );
    }
    const { service } = make(issues);
    const out = await service.find({ bugKey: 'ENG-1' });
    expect(out.candidates).toHaveLength(20);
    expect(out.candidates.slice(0, 3).map((c) => [c.key, c.matchedBy])).toEqual([
      ['SUP-1', 'terms'],
      ['SUP-2', 'terms'],
      ['SUP-3', 'terms'],
    ]);
    expect(out.candidates.slice(3).every((c) => c.matchedBy === 'recent')).toBe(true);
    expect(new Set(out.candidates.map((c) => c.key)).size).toBe(20);
    expect(out.message).toContain('20');
  });

  it('only searches requests created in the last 90 days', async () => {
    const old = new Date(Date.UTC(2026, 11, 15, 10) - 91 * DAY).toISOString();
    const { service } = make([req(1, { summary: 'Redirect loop', created: old })]);
    const out = await service.find({ bugKey: 'ENG-1' });
    expect(out.candidates).toEqual([]);
  });

  it('uses the recent pass alone when no terms can be extracted', async () => {
    // The bug summary has no usable terms.
    const port = new InMemoryJiraJsm({
      projects,
      issues: [{ ...bug, summary: 'It is' }, req(1, { summary: 'Anything' })],
    });
    const out2 = await createCandidateService({ port }).find({ bugKey: 'ENG-1' });
    expect(out2.searched?.terms).toEqual([]);
    expect(out2.searched?.recentFill).toBe(true);
    expect(out2.candidates.map((c) => [c.key, c.matchedBy])).toEqual([['SUP-1', 'recent']]);
  });
});

describe('AC-16: no candidates', () => {
  it('returns ok with a fixed message that repeats the search description', async () => {
    const { service } = make([]);
    const out = await service.find({ bugKey: 'ENG-1', searchTerms: 'login, SSO' });
    expect(out.status).toBe('ok');
    expect(out.candidates).toEqual([]);
    expect(out.message).toBe(
      'No matches found. Searched service projects: HLP, SUP; status: not Done; created within the last 90 days; ' +
        `search terms: ${out.searched?.terms.join(', ')}; at most 20 results.`,
    );
    expect(out.message).toContain('login');
  });
  it('searches nothing when the user can see no service project', async () => {
    const port = new InMemoryJiraJsm({ projects: [projects[0]], issues: [bug] });
    const out = await createCandidateService({ port }).find({ bugKey: 'ENG-1' });
    expect(out.status).toBe('ok');
    expect(out.searched?.serviceProjects).toEqual([]);
    expect(out.message).toContain('Searched service projects: none');
    expect(port.callLog).not.toContain('searchRequests');
  });
});

describe('ADR-0020: untrusted, redacted customer text', () => {
  const long = `${'Users cannot sign in. '.repeat(30)}tail`;
  it('puts customer text only in untrustedCustomerText and redacts names, emails and phone numbers', async () => {
    const { service } = make([
      req(1, {
        summary: 'Redirect loop reported by Jane Doe',
        description:
          'Jane Doe from Acme Analytics [demo] says sign-in loops. Mail jane.doe@acme.example or call +1 415 555 0100. Other customer Globex Retail [demo] too.',
        reporterDisplayName: 'Jane Doe',
        organizations: [{ id: 'o1', name: 'Acme Analytics [demo]' }],
      }),
      req(2, {
        summary: 'Redirect loop',
        description: 'Same problem.',
        organizations: [{ id: 'o2', name: 'Globex Retail [demo]' }],
      }),
    ]);
    const out = await service.find({ bugKey: 'ENG-1' });
    const first = out.candidates.find((c) => c.key === 'SUP-1');
    expect(first?.untrustedCustomerText.summary).toBe('Redirect loop reported by [redacted]');
    expect(first?.untrustedCustomerText.excerpt).toBe(
      '[redacted] from [redacted] says sign-in loops. Mail [redacted] or call [redacted]. Other customer [redacted] too.',
    );
    expect(Object.keys(first ?? {}).sort()).toEqual(['created', 'key', 'matchedBy', 'status', 'untrustedCustomerText']);
    const outside = JSON.stringify({ ...out, candidates: out.candidates.map((c) => ({ ...c, untrustedCustomerText: '' })) });
    for (const secret of ['Jane', 'Acme', 'Globex', 'example', '415', 'loops']) expect(outside).not.toContain(secret);
  });
  it('cuts the excerpt to 300 characters', async () => {
    const { service } = make([req(1, { summary: 'Redirect loop', description: long })]);
    const out = await service.find({ bugKey: 'ENG-1' });
    expect(out.candidates[0].untrustedCustomerText.excerpt.length).toBeLessThanOrEqual(300);
    expect(out.candidates[0].untrustedCustomerText.excerpt.endsWith('\u2026')).toBe(true);
  });
  it('returns the created date as YYYY-MM-DD and the status name', async () => {
    const { service } = make([
      req(1, { summary: 'Redirect loop', created: '2026-12-14T08:30:00.000Z', statusName: 'Waiting for support' }),
    ]);
    const out = await service.find({ bugKey: 'ENG-1' });
    expect(out.candidates[0]).toMatchObject({ created: '2026-12-14', status: 'Waiting for support' });
  });
});

describe('AC-32: read only', () => {
  it('writes nothing and never edits the bug', async () => {
    const { port, service } = make([req(1, { summary: 'Redirect loop' })]);
    await service.find({ bugKey: 'ENG-1', searchTerms: 'redirect' });
    expect(port.writeLog).toEqual([]);
    expect(port.links).toHaveLength(0);
    expect(port.issues.get('ENG-1')?.priorityName).toBe('Low');
  });
});

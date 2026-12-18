import { afterEach, describe, expect, it, vi } from 'vitest';
import { InMemoryJiraJsm, type FakeData, type FakeIssue } from '../../src/adapters/fake/jira-jsm-fake';
import { ApiError, TransientApiError } from '../../src/ports/jira-jsm';
import { createDraftContextService } from '../../src/services/draft-context-service';
import { messageFor } from '../../src/shared/messages';

const projects: FakeData['projects'] = [
  { key: 'ENG', name: 'Engineering', type: 'software' },
  { key: 'SUP', name: 'Support', type: 'service_desk', serviceDeskId: '1' },
];
const bug: FakeIssue = {
  key: 'ENG-1',
  projectKey: 'ENG',
  summary: 'SSO sign-in fails with a redirect loop',
  priorityName: 'Low',
  statusName: 'In Progress',
  statusCategory: 'indeterminate',
  resolutionName: null,
  fixVersions: [{ name: '2026.12', releaseDate: '2026-12-20' }],
  updated: '2026-12-14T09:30:00.000Z',
  reporterDisplayName: 'Rita Reporter',
  reporterAccountId: 'fixture-account-9',
};
const make = (extra: Partial<FakeData> = {}, issues: FakeIssue[] = [], links: FakeData['links'] = []) => {
  const port = new InMemoryJiraJsm({ projects, issues: [bug, ...issues], links, ...extra });
  return { port, service: createDraftContextService({ port }) };
};

afterEach(() => vi.restoreAllMocks());

describe('AC-24: allowlisted fields', () => {
  it('returns exactly the six allowlisted fields', async () => {
    const { service } = make();
    const out = await service.get({ bugKey: 'ENG-1' });
    expect(Object.keys(out).sort()).toEqual(
      ['fixVersions', 'resolution', 'status', 'statusCategory', 'summary', 'updated'].sort(),
    );
    expect(out).toEqual({
      summary: 'SSO sign-in fails with a redirect loop',
      status: 'In Progress',
      statusCategory: 'indeterminate',
      resolution: null,
      fixVersions: [{ name: '2026.12', releaseDate: '2026-12-20' }],
      updated: '2026-12-14T09:30:00.000Z',
    });
  });

  it('keeps the resolution of a resolved bug', async () => {
    const { port, service } = make();
    port.issues.set('ENG-1', {
      ...port.issues.get('ENG-1')!,
      statusName: 'Done',
      statusCategory: 'done',
      resolutionName: 'Fixed',
    });
    const out = await service.get({ bugKey: 'ENG-1' });
    expect(out).toMatchObject({ status: 'Done', statusCategory: 'done', resolution: 'Fixed' });
  });
});
describe('AC-25: no internal data', () => {
  it('leaves out comments, assignee, reporter and development information', async () => {
    const { port, service } = make();
    port.comments.push({ key: 'ENG-1', body: 'INTERNAL-NOTE do not share the root cause' });
    const out = await service.get({ bugKey: 'ENG-1' });
    const text = JSON.stringify(out);
    expect(text).not.toContain('INTERNAL-NOTE');
    expect(text).not.toContain('Rita Reporter');
    expect(text).not.toContain('fixture-account-9');
    expect(Object.keys(out)).not.toEqual(expect.arrayContaining(['comments', 'assignee', 'reporter', 'development']));
  });
});

describe('AC-26: redaction', () => {
  it('redacts organization names, reporter names and emails of linked requests from every string field', async () => {
    const { port, service } = make(
      {},
      [
        {
          key: 'SUP-1',
          projectKey: 'SUP',
          summary: 'Cannot log in',
          reporterDisplayName: 'Carol Customer',
          organizations: [{ id: '10', name: 'Acme Analytics [demo]' }],
        },
        {
          key: 'SUP-2',
          projectKey: 'SUP',
          summary: 'Also stuck',
          reporterDisplayName: 'Dan Client',
          organizations: [{ id: '11', name: 'Globex Retail' }],
        },
      ],
      [
        { from: 'ENG-1', to: 'SUP-1', type: 'Relates' },
        { from: 'ENG-1', to: 'SUP-2', type: 'Relates' },
      ],
    );
    port.issues.set('ENG-1', {
      ...port.issues.get('ENG-1')!,
      summary: 'Acme Analytics [demo] and carol customer report a loop, mail carol@acme.example.com',
      statusName: 'Waiting on Globex Retail',
      resolutionName: 'Fixed for Dan Client',
      fixVersions: [{ name: 'Acme Analytics [demo] hotfix', releaseDate: '2026-12-20' }],
    });
    const out = await service.get({ bugKey: 'ENG-1' });
    expect(out).toEqual({
      summary: '[redacted] and [redacted] report a loop, mail [redacted]',
      status: 'Waiting on [redacted]',
      statusCategory: 'indeterminate',
      resolution: 'Fixed for [redacted]',
      fixVersions: [{ name: '[redacted] hotfix', releaseDate: '2026-12-20' }],
      updated: expect.any(String),
    });
  });
});
describe('AC-88: linked key cap', () => {
  const linked = (count: number) => {
    const issues: FakeIssue[] = [];
    const links: FakeData['links'] = [];
    for (let n = 1; n <= count; n++) {
      issues.push({
        key: `SUP-${n}`,
        projectKey: 'SUP',
        summary: `Request ${n}`,
        reporterDisplayName: `Reporter${n} Person`,
        organizations: [{ id: String(n), name: `Org${n} Holdings` }],
      });
      links.push({ from: 'ENG-1', to: `SUP-${n}`, type: 'Relates' });
    }
    return make({}, issues, links);
  };
  const asked = (read: { mock: { calls: unknown[][] } }): string[] => read.mock.calls.flatMap((c) => c[0] as string[]);

  it('reads only the first 200 of 1,000 linked keys, in numeric-aware key order', async () => {
    const { port, service } = linked(1000);
    port.links.reverse();
    const read = vi.spyOn(port, 'getRequests');
    await service.get({ bugKey: 'ENG-1' });
    expect(read).toHaveBeenCalledTimes(1);
    expect(asked(read)).toEqual(Array.from({ length: 200 }, (_, i) => `SUP-${i + 1}`));
  });

  it('collects redaction names from the first 200 keys only', async () => {
    const { port, service } = linked(201);
    port.issues.set('ENG-1', {
      ...port.issues.get('ENG-1')!,
      summary: 'Org200 Holdings and Org201 Holdings and Reporter200 Person and Reporter201 Person',
    });
    const out = await service.get({ bugKey: 'ENG-1' });
    expect(out).toMatchObject({ summary: '[redacted] and Org201 Holdings and [redacted] and Reporter201 Person' });
  });

  it('with exactly 200 linked keys every name is redacted', async () => {
    const { port, service } = linked(200);
    port.issues.set('ENG-1', { ...port.issues.get('ENG-1')!, summary: 'Org200 Holdings' });
    expect(await service.get({ bugKey: 'ENG-1' })).toMatchObject({ summary: '[redacted]' });
  });

  it('reads a repeated linked key once and reads nothing for a bug with no links', async () => {
    const { port, service } = make({}, [{ key: 'SUP-1', projectKey: 'SUP', summary: 'x' }]);
    const read = vi.spyOn(port, 'getRequests');
    await service.get({ bugKey: 'ENG-1' });
    expect(read).not.toHaveBeenCalled();
    vi.spyOn(port, 'getBug').mockResolvedValue({
      key: 'ENG-1',
      summary: 'x',
      priorityName: 'Low',
      priorityId: '4',
      projectType: 'software',
      linkedIssueKeys: ['SUP-1', 'SUP-1'],
    });
    await service.get({ bugKey: 'ENG-1' });
    expect(asked(read)).toEqual(['SUP-1']);
  });

  it('passes the consent error from the request read through unchanged', async () => {
    const { port, service } = linked(2);
    const consent = Object.assign(new Error('consent'), { name: 'NEEDS_AUTHENTICATION_ERR' });
    port.failNext('getRequests', consent);
    await expect(service.get({ bugKey: 'ENG-1' })).rejects.toBe(consent);
  });

  it('maps a failed request read to a fixed message', async () => {
    const { port, service } = linked(2);
    port.failNext('getRequests', new TransientApiError('secret body'));
    expect(await service.get({ bugKey: 'ENG-1' })).toEqual({ error: messageFor('transient') });
  });
});

describe('guards', () => {
  it('AC-28: returns only a fixed error for a bug the user cannot view', async () => {
    const { port, service } = make({ invisibleKeys: ['ENG-1'] });
    const out = await service.get({ bugKey: 'ENG-1' });
    expect(out).toEqual({ error: messageFor('not-visible') });
    expect(Object.keys(out)).toEqual(['error']);
    expect(port.callLog).not.toContain('getDraftFields');
  });

  it('AC-42: returns the Jira Service Management message when JSM is missing', async () => {
    const { service } = make({ jsmAvailable: false });
    expect(await service.get({ bugKey: 'ENG-1' })).toEqual({
      error: 'ChurnShield needs Jira Service Management, and your account needs access to it.',
    });
  });

  it('rejects a malformed bug key without calling the port', async () => {
    const { port, service } = make();
    expect(await service.get({ bugKey: 'ENG-1" OR 1=1' })).toEqual({ error: messageFor('invalid-input') });
    expect(port.callLog).toEqual([]);
  });

  it('rejects a service request as the bug', async () => {
    const { service } = make({}, [{ key: 'SUP-1', projectKey: 'SUP', summary: 'x' }]);
    expect(await service.get({ bugKey: 'SUP-1' })).toEqual({ error: messageFor('not-engineering') });
  });

  it('maps transient and API failures to fixed messages without echoing the cause', async () => {
    const a = make();
    a.port.failNext('getDraftFields', new TransientApiError('secret body'));
    expect(await a.service.get({ bugKey: 'ENG-1' })).toEqual({ error: messageFor('transient') });
    const b = make();
    b.port.failNext('getDraftFields', new ApiError(400, 'secret body'));
    expect(await b.service.get({ bugKey: 'ENG-1' })).toEqual({ error: messageFor('api-error') });
    const c = make();
    c.port.failNext('getBug', new Error('secret body'));
    expect(await c.service.get({ bugKey: 'ENG-1' })).toEqual({ error: messageFor('unexpected') });
  });
});

describe('AC-27 and AC-32: read only', () => {
  it('writes nothing', async () => {
    const { port, service } = make();
    await service.get({ bugKey: 'ENG-1' });
    expect(port.writeLog).toEqual([]);
    expect(port.links).toEqual([]);
    expect(port.issues.get('ENG-1')?.priorityName).toBe('Low');
  });
});

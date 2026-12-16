import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  requestJira: vi.fn(),
  asApp: vi.fn(),
}));

vi.mock('@forge/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@forge/api')>();
  return {
    ...actual,
    default: { asUser: vi.fn(() => ({ requestJira: hoisted.requestJira })), asApp: hoisted.asApp },
  };
});

import api, { type Route } from '@forge/api';
import type { FakeData, FakeIssue } from '../../src/adapters/fake/jira-jsm-fake';
import { LiveJiraJsm, buildSearchJql } from '../../src/adapters/live/jira-jsm-live';
import { ApiError, NotVisibleError, TransientApiError } from '../../src/ports/jira-jsm';
import { ORG_FIELD_CACHE_KEY, MemoryStore } from '../../src/storage/kv';
import fieldList from './fixtures/field-list.json';
import bugFixture from './fixtures/issue-bug.json';
import draftFixture from './fixtures/issue-draft-fields.json';
import requestFixture from './fixtures/issue-bulkfetch.json';
import jsmInfo from './fixtures/jsm-info-200.json';
import searchFixture from './fixtures/search-jql.json';
import slaNone from './fixtures/request-sla-none.json';
import slaRunning from './fixtures/request-sla-running.json';
import serviceDeskList from './fixtures/servicedesk-list.json';
import { runJiraJsmContract } from './jira-jsm.contract';
import { BUG_KEY, SCENARIOS, type ScenarioName } from './scenarios';

const ORG_FIELD = 'customfield_10002';
const DAY_MS = 24 * 60 * 60 * 1000;

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Answers Jira REST paths from scenario data, in the shapes recorded in the fixtures. */
function jiraFromScenario(
  data: FakeData,
  calls: string[] = [],
): (path: Route, init?: { method?: string; body?: string }) => Promise<Response> {
  const invisible = new Set(data.invisibleKeys ?? []);
  const issues = new Map(data.issues.map((i) => [i.key, i]));
  const links = data.links ?? [];
  const linkTemplate = bugFixture.fields.issuelinks[0];

  const linksOf = (key: string): unknown[] => [
    ...links
      .filter((l) => l.from === key)
      .map((l) => ({ ...linkTemplate, outwardIssue: { id: '1', key: l.to } })),
    ...links
      .filter((l) => l.to === key)
      .map((l) => ({ ...linkTemplate, outwardIssue: undefined, inwardIssue: { id: '1', key: l.from } })),
  ];

  const STANDARD_PRIORITIES = ['highest', 'high', 'medium', 'low', 'lowest'];
  const priorityIdOf = (issue: FakeIssue): string | undefined => {
    if (issue.priorityId !== undefined) return issue.priorityId ?? undefined;
    const index = STANDARD_PRIORITIES.indexOf((issue.priorityName ?? '').toLowerCase());
    return index === -1 ? undefined : String(index + 1);
  };

  const issueBody = (issue: FakeIssue, wanted: string[]): unknown => {
    const project = data.projects.find((p) => p.key === issue.projectKey);
    const requestTemplate = requestFixture.issues[0];
    const all: Record<string, unknown> = {
      summary: issue.summary,
      priority: issue.priorityName ? { id: priorityIdOf(issue), name: issue.priorityName } : null,
      project: { key: issue.projectKey, name: project?.name ?? '', projectTypeKey: project?.type ?? 'software' },
      issuelinks: linksOf(issue.key),
      status: {
        name: issue.statusName ?? 'Open',
        statusCategory: { key: issue.statusCategory ?? 'new', name: 'x' },
      },
      reporter: { accountId: 'fixture-account-1', displayName: issue.reporterDisplayName ?? null },
      [ORG_FIELD]: (issue.organizations ?? []).map((o) => ({ id: o.id, name: o.name })),
      resolution: issue.resolutionName ? { name: issue.resolutionName } : null,
      fixVersions: (issue.fixVersions ?? []).map((v) => ({ id: '1', name: v.name, ...(v.releaseDate ? { releaseDate: v.releaseDate } : {}) })),
      updated: issue.updated ?? '2026-12-14T16:45:00.000+0000',
    };
    const fields = Object.fromEntries(wanted.filter((f) => f in all).map((f) => [f, all[f]]));
    return { ...requestTemplate, key: issue.key, fields };
  };

  const slaBody = (issue: FakeIssue): unknown => {
    const sla = issue.sla ?? { kind: 'none' };
    if (sla.kind === 'none') return slaNone;
    const body = structuredClone(slaRunning);
    const cycle = body.values[0].ongoingCycle;
    if (sla.kind === 'breached') cycle.breached = true;
    if (sla.kind === 'paused') cycle.paused = true;
    if (sla.kind === 'running') cycle.breachTime.epochMillis = sla.breachAtMs;
    return body;
  };

  return async (path: Route, init) => {
    const url = new URL(path.value, 'https://example.atlassian.net');
    calls.push(url.pathname);
    if (url.pathname === '/rest/servicedeskapi/info') {
      return data.jsmAvailable === false ? json({}, 404) : json(jsmInfo);
    }
    if (url.pathname === '/rest/api/3/field') return json(fieldList);
    if (url.pathname === '/rest/servicedeskapi/servicedesk') {
      const template = serviceDeskList.values[0];
      const values = data.projects
        .filter((p) => p.type === 'service_desk')
        .map((p) => ({ ...template, id: p.serviceDeskId ?? p.key, projectKey: p.key, projectName: p.name }));
      return json({ ...serviceDeskList, size: values.length, values });
    }
    if (url.pathname === '/rest/api/3/issueLink' && init?.method === 'POST') {
      const sent = JSON.parse(init.body ?? '{}') as {
        type: { name: string };
        inwardIssue: { key: string };
        outwardIssue: { key: string };
      };
      links.push({ from: sent.inwardIssue.key, to: sent.outwardIssue.key, type: sent.type.name });
      return new Response(null, { status: 201 });
    }
    if (url.pathname === '/rest/api/3/search/jql' && init?.method === 'POST') {
      const sent = JSON.parse(init.body ?? '{}') as { jql: string; fields: string[]; maxResults: number };
      const projectKeys = /project in \(([^)]*)\)/.exec(sent.jql)?.[1].match(/"([A-Z0-9_]+)"/g)?.map((k) => k.slice(1, -1)) ?? [];
      const bugKey = /linkedIssues\("([A-Z0-9_-]+)"\)/.exec(sent.jql)?.[1] ?? '';
      const linked = new Set(links.flatMap((l) => (l.from === bugKey ? [l.to] : l.to === bugKey ? [l.from] : [])));
      const template = searchFixture.issues[0];
      const found = [...issues.values()]
        .filter((i) => projectKeys.includes(i.projectKey) && i.statusCategory !== 'done')
        .filter((i) => !invisible.has(i.key) && !linked.has(i.key) && i.key !== bugKey)
        .slice(0, sent.maxResults)
        .map((i) => {
          const all: Record<string, unknown> = {
            summary: i.summary,
            description: {
              type: 'doc',
              version: 1,
              content: [{ type: 'paragraph', content: [{ type: 'text', text: i.description ?? '' }] }],
            },
            created: i.created ?? template.fields.created,
            status: { name: i.statusName ?? 'Open', statusCategory: { key: i.statusCategory ?? 'new', name: 'x' } },
            reporter: { accountId: 'fixture-account-1', displayName: i.reporterDisplayName ?? null },
            [ORG_FIELD]: (i.organizations ?? []).map((o) => ({ id: o.id, name: o.name })),
          };
          return { ...template, key: i.key, fields: Object.fromEntries(sent.fields.filter((n) => n in all).map((n) => [n, all[n]])) };
        });
      return json({ issues: found });
    }
    if (url.pathname === '/rest/api/3/issue/bulkfetch' && init?.method === 'POST') {
      const sent = JSON.parse(init.body ?? '{}') as { issueIdsOrKeys: string[]; fields: string[] };
      const found = sent.issueIdsOrKeys
        .filter((key) => issues.has(key) && !invisible.has(key))
        .map((key) => issueBody(issues.get(key)!, sent.fields));
      return json({ expand: '', issues: found, issueErrors: [] });
    }
    const slaMatch = /^\/rest\/servicedeskapi\/request\/([A-Z0-9_-]+)\/sla$/.exec(url.pathname);
    if (slaMatch) {
      const issue = issues.get(slaMatch[1]);
      if (invisible.has(slaMatch[1])) return json({}, 403);
      if (!issue) return json({}, 404);
      return json(slaBody(issue));
    }
    const match = /^\/rest\/api\/3\/issue\/([A-Z0-9_-]+)$/.exec(url.pathname);
    if (match) {
      const issue = issues.get(match[1]);
      if (invisible.has(match[1])) return json({}, 403);
      if (!issue) return json({}, 404);
      return json(issueBody(issue, (url.searchParams.get('fields') ?? '').split(',')));
    }
    return json({}, 404);
  };
}

function makeLive(scenario: ScenarioName, calls: string[] = []): LiveJiraJsm {
  hoisted.requestJira.mockImplementation(jiraFromScenario(structuredClone(SCENARIOS[scenario]), calls));
  return new LiveJiraJsm({ store: new MemoryStore(), clock: () => Date.UTC(2026, 11, 15, 10) });
}

beforeEach(() => {
  hoisted.requestJira.mockReset();
  hoisted.asApp.mockReset();
  vi.mocked(api.asUser).mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

runJiraJsmContract('live adapter replaying fixtures', (scenario) => makeLive(scenario), [
  'getJsmStatus',
  'getBug',
  'getRequests',
  'getSla',
  'listServiceDesks',
  'searchRequests',
  'getDraftFields',
  'createRelatesLink',
]);

describe('getSla, listServiceDesks and createRelatesLink on the live adapter', () => {
  it('getSla reads the request SLA path as the user and uses fetch time when breachTime is absent', async () => {
    const calls: string[] = [];
    const body = structuredClone(slaRunning);
    const cycle = body.values[0].ongoingCycle as Record<string, unknown>;
    delete cycle.breachTime;
    hoisted.requestJira.mockImplementation(async (path: Route) => {
      calls.push(path.value);
      return json(body);
    });
    const live = new LiveJiraJsm({ store: new MemoryStore(), clock: () => Date.UTC(2026, 11, 15, 10) });
    expect(await live.getSla('ITS-1')).toEqual({
      kind: 'running',
      breachAtMs: Date.UTC(2026, 11, 15, 10) + 5_400_000,
    });
    expect(calls).toEqual(['/rest/servicedeskapi/request/ITS-1/sla']);
  });

  it('getSla maps 404 to NotVisibleError and 503 to TransientApiError', async () => {
    const live = new LiveJiraJsm({ store: new MemoryStore(), clock: () => 0 });
    hoisted.requestJira.mockResolvedValueOnce(json({}, 404)).mockResolvedValueOnce(json({}, 503));
    await expect(live.getSla('ITS-1')).rejects.toBeInstanceOf(NotVisibleError);
    await expect(live.getSla('ITS-1')).rejects.toBeInstanceOf(TransientApiError);
  });

  it('listServiceDesks sorts by project name', async () => {
    hoisted.requestJira.mockResolvedValue(json(serviceDeskList));
    const live = new LiveJiraJsm({ store: new MemoryStore(), clock: () => 0 });
    expect(await live.listServiceDesks()).toEqual([
      { id: '1', projectKey: 'SUP', projectName: 'Customer Support' },
      { id: '2', projectKey: 'ITH', projectName: 'IT Help' },
      { id: '3', projectKey: 'WKP', projectName: 'Workplace Services' },
    ]);
  });

  it('listServiceDesks returns only the first 25 by project name, reading every page', async () => {
    const desk = (n: number) => ({
      ...serviceDeskList.values[0],
      id: String(n),
      projectKey: `P${n}`,
      projectName: `Desk ${String(n).padStart(2, '0')}`,
    });
    const all = Array.from({ length: 30 }, (_, i) => desk(30 - i));
    hoisted.requestJira.mockImplementation(async (path: Route) => {
      const start = Number(new URL(path.value, 'https://example.atlassian.net').searchParams.get('start') ?? '0');
      const values = all.slice(start, start + 20);
      return json({ ...serviceDeskList, start, limit: 20, isLastPage: start + 20 >= all.length, values });
    });
    const live = new LiveJiraJsm({ store: new MemoryStore(), clock: () => 0 });
    const desks = await live.listServiceDesks();
    expect(desks).toHaveLength(25);
    expect(desks[0].projectName).toBe('Desk 01');
    expect(desks[24].projectName).toBe('Desk 25');
  });

  it('createRelatesLink posts a Relates link with the bug as inward and the request as outward (ADR-0009)', async () => {
    hoisted.requestJira.mockResolvedValue(new Response(null, { status: 201 }));
    const live = new LiveJiraJsm({ store: new MemoryStore(), clock: () => 0 });
    await live.createRelatesLink('ENG-1', 'SUP-4');
    const [path, init] = hoisted.requestJira.mock.calls[0] as [Route, { method: string; body: string }];
    expect(path.value).toBe('/rest/api/3/issueLink');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({
      type: { name: 'Relates' },
      inwardIssue: { key: 'ENG-1' },
      outwardIssue: { key: 'SUP-4' },
    });
  });

  it('createRelatesLink maps 403 to NotVisibleError', async () => {
    hoisted.requestJira.mockResolvedValue(json({}, 403));
    const live = new LiveJiraJsm({ store: new MemoryStore(), clock: () => 0 });
    await expect(live.createRelatesLink('ENG-1', 'SUP-4')).rejects.toBeInstanceOf(NotVisibleError);
  });
});

describe('searchRequests on the live adapter', () => {
  const query = {
    projectKeys: ['ITS', 'SUP'],
    createdWithinDays: 90,
    terms: ['sign in', 'say "hi" \\ now'],
    notLinkedTo: 'PLAT-2',
    limit: 20,
  };

  it('builds the exact JQL with quoted and escaped values (ADR-0014)', () => {
    expect(buildSearchJql(query)).toBe(
      'project in ("ITS", "SUP") AND statusCategory != Done AND created >= -90d' +
        ' AND issue not in linkedIssues("PLAT-2")' +
        ' AND (text ~ "sign in" OR text ~ "say \\"hi\\" \\\\ now") ORDER BY created DESC',
    );
  });

  it('drops the text clause when there are no terms', () => {
    expect(buildSearchJql({ ...query, terms: [] })).toBe(
      'project in ("ITS", "SUP") AND statusCategory != Done AND created >= -90d' +
        ' AND issue not in linkedIssues("PLAT-2") ORDER BY created DESC',
    );
  });

  it('posts the JQL with the wanted fields and maps results, converting ADF to plain text', async () => {
    const calls: [Route, { method: string; body: string }][] = [];
    hoisted.requestJira.mockImplementation(async (path: Route, init: { method: string; body: string }) => {
      calls.push([path, init]);
      return path.value === '/rest/api/3/field' ? json(fieldList) : json(searchFixture);
    });
    const live = new LiveJiraJsm({ store: new MemoryStore(), clock: () => 0 });
    const out = await live.searchRequests(query);
    const [path, init] = calls[1];
    expect(path.value).toBe('/rest/api/3/search/jql');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({
      jql: buildSearchJql(query),
      fields: ['summary', 'description', 'created', 'status', 'reporter', ORG_FIELD],
      maxResults: 20,
    });
    expect(out).toEqual([
      {
        key: 'ITS-11',
        summary: 'Fixture request summary one',
        descriptionText: 'Fixture description line one.\nFixture description line two.',
        created: '2026-12-14T09:30:00.000Z',
        statusName: 'Waiting for support',
        reporterDisplayName: 'Fixture Reporter One',
        organizationNames: ['Fixture Organization One'],
      },
      {
        key: 'ITS-12',
        summary: 'Fixture request summary two',
        descriptionText: '',
        created: '2026-12-13T08:00:00.000Z',
        statusName: 'Open',
        reporterDisplayName: 'Fixture Reporter Two',
        organizationNames: [],
      },
    ]);
  });

  it('filters out resolved requests and the bug itself in code and applies the limit', async () => {
    const body = structuredClone(searchFixture);
    body.issues[1].fields.status.statusCategory.key = 'done';
    body.issues.push({ ...structuredClone(body.issues[0]), key: 'PLAT-2' });
    hoisted.requestJira.mockImplementation(async (path: Route) =>
      path.value === '/rest/api/3/field' ? json(fieldList) : json(body),
    );
    const live = new LiveJiraJsm({ store: new MemoryStore(), clock: () => 0 });
    expect((await live.searchRequests(query)).map((c) => c.key)).toEqual(['ITS-11']);
  });

  it('makes no call without service projects', async () => {
    const live = new LiveJiraJsm({ store: new MemoryStore(), clock: () => 0 });
    expect(await live.searchRequests({ ...query, projectKeys: [] })).toEqual([]);
    expect(hoisted.requestJira).not.toHaveBeenCalled();
  });

  it('maps a 503 to TransientApiError', async () => {
    hoisted.requestJira.mockImplementation(async (path: Route) =>
      path.value === '/rest/api/3/field' ? json(fieldList) : json({}, 503),
    );
    const live = new LiveJiraJsm({ store: new MemoryStore(), clock: () => 0 });
    await expect(live.searchRequests(query)).rejects.toBeInstanceOf(TransientApiError);
  });
});

describe('getDraftFields on the live adapter', () => {
  it('requests only the allowlisted fields and maps them by name (AC-24)', async () => {
    const calls: string[] = [];
    hoisted.requestJira.mockImplementation(async (path: Route) => {
      calls.push(path.value);
      return json({ ...draftFixture, assignee: { displayName: 'Fixture Assignee' }, comment: { total: 3 } });
    });
    const live = new LiveJiraJsm({ store: new MemoryStore(), clock: () => 0 });
    const out = await live.getDraftFields('PLAT-2');
    expect(calls).toEqual(['/rest/api/3/issue/PLAT-2?fields=summary%2Cstatus%2Cresolution%2CfixVersions%2Cupdated']);
    expect(out).toEqual({
      summary: 'Fixture bug summary',
      statusName: 'In Progress',
      statusCategory: 'indeterminate',
      resolutionName: null,
      fixVersions: [
        { name: 'Fixture release 1.2', releaseDate: '2026-12-20' },
        { name: 'Fixture release 1.3', releaseDate: null },
      ],
      updated: '2026-12-14T16:45:00.000Z',
    });
  });

  it('maps 404 to NotVisibleError (AC-28)', async () => {
    hoisted.requestJira.mockResolvedValue(json({}, 404));
    const live = new LiveJiraJsm({ store: new MemoryStore(), clock: () => 0 });
    await expect(live.getDraftFields('PLAT-2')).rejects.toBeInstanceOf(NotVisibleError);
  });
});
describe('live adapter runs as the current user (AC-51)', () => {
  it('uses asUser for every call and never asApp', async () => {
    const live = makeLive('three-linked');
    await live.getJsmStatus();
    await live.getBug(BUG_KEY);
    await live.getRequests(['SUP-1', 'SUP-2']);
    expect(hoisted.requestJira.mock.calls.length).toBeGreaterThan(0);
    expect(vi.mocked(api.asUser)).toHaveBeenCalledTimes(hoisted.requestJira.mock.calls.length);
    expect(hoisted.asApp).not.toHaveBeenCalled();
  });

  it('AC-68: getJsmStatus maps 404 to missing and reads the info path', async () => {
    const calls: string[] = [];
    expect(await makeLive('jsm-missing', calls).getJsmStatus()).toBe('missing');
    expect(calls).toEqual(['/rest/servicedeskapi/info']);
  });

  describe('AC-68: the availability check reads /info status codes', () => {
    const liveWithInfoStatus = (status: number): LiveJiraJsm => {
      hoisted.requestJira.mockResolvedValue(status === 200 ? json(jsmInfo) : json({}, status));
      return new LiveJiraJsm({ store: new MemoryStore(), clock: () => 0 });
    };

    it('200 is available', async () => {
      expect(await liveWithInfoStatus(200).getJsmStatus()).toBe('available');
      expect(String(hoisted.requestJira.mock.calls[0][0].value)).toBe('/rest/servicedeskapi/info');
    });

    it('403 is missing', async () => {
      expect(await liveWithInfoStatus(403).getJsmStatus()).toBe('missing');
    });

    it('404 is missing', async () => {
      expect(await liveWithInfoStatus(404).getJsmStatus()).toBe('missing');
    });

    it('500 is still a retryable error, not missing (RC-01)', async () => {
      await expect(liveWithInfoStatus(500).getJsmStatus()).rejects.toBeInstanceOf(TransientApiError);
    });

    it('a 429 that repeats is still a retryable error, not missing', async () => {
      vi.useFakeTimers();
      const live = liveWithInfoStatus(429);
      const pending = live.getJsmStatus().catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(500);
      expect(await pending).toBeInstanceOf(TransientApiError);
    });

    it('401 is an ApiError, not missing', async () => {
      await expect(liveWithInfoStatus(401).getJsmStatus()).rejects.toBeInstanceOf(ApiError);
    });
  });

  it('getBug reads links in both directions and the project type', async () => {
    hoisted.requestJira.mockImplementation(
      jiraFromScenario({
        projects: SCENARIOS['three-linked'].projects,
        issues: SCENARIOS['three-linked'].issues,
        links: [
          { from: BUG_KEY, to: 'SUP-1', type: 'Relates' },
          { from: 'SUP-2', to: BUG_KEY, type: 'Blocks' },
        ],
      }),
    );
    const live = new LiveJiraJsm({ store: new MemoryStore(), clock: () => 0 });
    expect([...(await live.getBug(BUG_KEY)).linkedIssueKeys].sort()).toEqual(['SUP-1', 'SUP-2']);
  });

  describe('getBug priority id (AC-71, AC-72)', () => {
    const bugWithPriority = (priority: unknown) => ({
      ...bugFixture,
      fields: { ...bugFixture.fields, priority },
    });
    const read = async (body: unknown) => {
      hoisted.requestJira.mockResolvedValueOnce(json(body));
      return new LiveJiraJsm({ store: new MemoryStore(), clock: () => 0 }).getBug('PLAT-2');
    };

    it('returns the id from fields.priority.id in the recorded issue', async () => {
      expect(await read(bugFixture)).toMatchObject({ priorityName: 'Medium', priorityId: '3' });
    });

    it('returns a translated name with its system id', async () => {
      expect(await read(bugWithPriority({ id: '4', name: 'Niedrig' }))).toMatchObject({
        priorityName: 'Niedrig',
        priorityId: '4',
      });
    });

    it('returns a custom priority id unchanged', async () => {
      expect(await read(bugWithPriority({ id: '10001', name: 'P3' }))).toMatchObject({
        priorityName: 'P3',
        priorityId: '10001',
      });
    });

    it('reads a numeric id as a string', async () => {
      expect((await read(bugWithPriority({ id: 4, name: 'Niedrig' }))).priorityId).toBe('4');
    });

    it('tolerates a priority with no id', async () => {
      expect(await read(bugWithPriority({ name: 'Medium' }))).toMatchObject({ priorityName: 'Medium', priorityId: null });
    });

    it('tolerates an id that is not a string or number', async () => {
      expect((await read(bugWithPriority({ id: { x: 1 }, name: 'Medium' }))).priorityId).toBeNull();
    });

    it('returns null name and id when the priority is null or absent', async () => {
      expect(await read(bugWithPriority(null))).toMatchObject({ priorityName: null, priorityId: null });
      const fieldsWithoutPriority: Record<string, unknown> = { ...bugFixture.fields };
      delete fieldsWithoutPriority.priority;
      expect(await read({ ...bugFixture, fields: fieldsWithoutPriority })).toMatchObject({
        priorityName: null,
        priorityId: null,
      });
    });
  });
});

describe('error mapping and retry', () => {
  const live = () => new LiveJiraJsm({ store: new MemoryStore(), clock: () => 0 });

  it('maps 403 and 404 to NotVisibleError', async () => {
    hoisted.requestJira.mockResolvedValueOnce(json({}, 403)).mockResolvedValueOnce(json({}, 404));
    await expect(live().getBug('ENG-1')).rejects.toBeInstanceOf(NotVisibleError);
    await expect(live().getBug('ENG-1')).rejects.toBeInstanceOf(NotVisibleError);
  });

  it('maps 5xx to TransientApiError', async () => {
    hoisted.requestJira.mockResolvedValue(json({}, 503));
    await expect(live().getBug('ENG-1')).rejects.toBeInstanceOf(TransientApiError);
    expect(hoisted.requestJira).toHaveBeenCalledTimes(1);
  });

  it('maps other non-2xx statuses to ApiError with the status and never echoes the body', async () => {
    hoisted.requestJira.mockResolvedValue(json({ message: 'Customer Jane Roe jane@example.com' }, 400));
    const error = await live().getBug('ENG-1').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(400);
    expect((error as ApiError).message).not.toContain('Jane');
    expect((error as ApiError).message).not.toContain('example.com');
  });

  it('retries a 429 once after 500 ms and then succeeds', async () => {
    vi.useFakeTimers();
    hoisted.requestJira.mockResolvedValueOnce(json({}, 429)).mockResolvedValueOnce(json(bugFixture));
    const pending = live().getBug('PLAT-2');
    await vi.advanceTimersByTimeAsync(499);
    expect(hoisted.requestJira).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toMatchObject({ key: 'PLAT-2', priorityName: 'Medium' });
    expect(hoisted.requestJira).toHaveBeenCalledTimes(2);
  });

  it('maps a second 429 to TransientApiError without a third attempt', async () => {
    vi.useFakeTimers();
    hoisted.requestJira.mockResolvedValue(json({}, 429));
    const pending = live().getBug('ENG-1').catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(500);
    expect(await pending).toBeInstanceOf(TransientApiError);
    expect(hoisted.requestJira).toHaveBeenCalledTimes(2);
  });

  it('maps a network failure to TransientApiError', async () => {
    hoisted.requestJira.mockRejectedValue(new Error('socket hang up for jane@example.com'));
    const error = await live().getBug('ENG-1').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TransientApiError);
    expect((error as Error).message).not.toContain('jane');
  });

  it('maps a call that takes longer than 10 s to TransientApiError', async () => {
    vi.useFakeTimers();
    hoisted.requestJira.mockReturnValue(new Promise(() => undefined));
    const pending = live().getBug('ENG-1').catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await pending).toBeInstanceOf(TransientApiError);
  });
});

describe('Organizations field id cache', () => {
  it('discovers the field once, reuses it for 24 hours, then refetches', async () => {
    const calls: string[] = [];
    hoisted.requestJira.mockImplementation(jiraFromScenario(structuredClone(SCENARIOS['three-linked']), calls));
    const store = new MemoryStore();
    let now = Date.UTC(2026, 11, 15, 10);
    const start = now;
    const live = new LiveJiraJsm({ store, clock: () => now });
    const fieldCalls = () => calls.filter((c) => c === '/rest/api/3/field').length;

    const first = await live.getRequests(['SUP-1']);
    expect(first[0].organizations).toEqual([{ id: 'org-1', name: 'Fixture Org 1' }]);
    expect(fieldCalls()).toBe(1);
    expect(await store.get(ORG_FIELD_CACHE_KEY)).toEqual({ fieldId: ORG_FIELD, savedAtMs: start });

    now = start + 1000;
    await live.getRequests(['SUP-1']);
    expect(fieldCalls()).toBe(1);

    now = start + DAY_MS;
    await live.getRequests(['SUP-1']);
    expect(fieldCalls()).toBe(1);

    now = start + DAY_MS + 1;
    await live.getRequests(['SUP-1']);
    expect(fieldCalls()).toBe(2);
  });

  it('makes no calls for an empty key list', async () => {
    const live = new LiveJiraJsm({ store: new MemoryStore(), clock: () => 0 });
    expect(await live.getRequests([])).toEqual([]);
    expect(hoisted.requestJira).not.toHaveBeenCalled();
  });
});

describe('getRequests reads with bulk fetch', () => {
  const bulkCalls = (): { path: string; method: string; body: { issueIdsOrKeys: string[]; fields: string[] } }[] =>
    hoisted.requestJira.mock.calls
      .map((args) => {
        const [path, init] = args as [Route, { method?: string; body?: string } | undefined];
        return { path: path.value, method: init?.method ?? 'GET', body: init?.body };
      })
      .filter((c) => c.path === '/rest/api/3/issue/bulkfetch')
      .map((c) => ({ path: c.path, method: c.method, body: JSON.parse(c.body ?? '{}') }));

  const fixtureIssue = (key: string, extra: Record<string, unknown> = {}) => ({
    ...requestFixture.issues[0],
    key,
    fields: { ...requestFixture.issues[0].fields, ...extra },
  });

  /** Answers the field lookup, and bulk fetch with whatever `bulk` returns for the keys asked. */
  const liveWith = (bulk: (keys: string[]) => Response | Promise<Response>): LiveJiraJsm => {
    hoisted.requestJira.mockImplementation(async (path: Route, init?: { body?: string }) => {
      if (path.value === '/rest/api/3/field') return json(fieldList);
      if (path.value === '/rest/api/3/issue/bulkfetch') return bulk((JSON.parse(init?.body ?? '{}') as { issueIdsOrKeys: string[] }).issueIdsOrKeys);
      return json({}, 404);
    });
    return new LiveJiraJsm({ store: new MemoryStore(), clock: () => 0 });
  };

  const keysUpTo = (n: number): string[] => Array.from({ length: n }, (_, i) => `SUP-${i + 1}`);
  const allFound = (keys: string[]): Response => json({ issues: keys.map((k) => fixtureIssue(k)), issueErrors: [] });

  it('AC-88: posts the keys with status, project, reporter and the Organizations field', async () => {
    const live = makeLive('three-linked');
    const views = await live.getRequests(['SUP-1', 'SUP-2']);
    expect(views.map((v) => v.key)).toEqual(['SUP-1', 'SUP-2']);
    const calls = bulkCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('POST');
    expect(calls[0].body).toEqual({ issueIdsOrKeys: ['SUP-1', 'SUP-2'], fields: ['status', 'project', 'reporter', ORG_FIELD] });
    expect(hoisted.requestJira.mock.calls.some((args) => /\/rest\/api\/3\/issue\/SUP-/.test((args[0] as Route).value))).toBe(false);
  });

  it('AC-88: 200 keys make exactly 2 bulk calls of 100 keys', async () => {
    const live = liveWith(allFound);
    const views = await live.getRequests(keysUpTo(200));
    expect(views).toHaveLength(200);
    expect(bulkCalls().map((c) => c.body.issueIdsOrKeys.length)).toEqual([100, 100]);
  });

  it('AC-88: 201 keys make 3 bulk calls, and 100 keys make 1', async () => {
    await liveWith(allFound).getRequests(keysUpTo(201));
    expect(bulkCalls().map((c) => c.body.issueIdsOrKeys.length)).toEqual([100, 100, 1]);
    hoisted.requestJira.mockReset();
    await liveWith(allFound).getRequests(keysUpTo(100));
    expect(bulkCalls().map((c) => c.body.issueIdsOrKeys.length)).toEqual([100]);
  });

  it('AC-88: bulk calls run one after another', async () => {
    let running = 0;
    let peak = 0;
    const live = liveWith(async (keys) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return allFound(keys);
    });
    await live.getRequests(keysUpTo(250));
    expect(bulkCalls()).toHaveLength(3);
    expect(peak).toBe(1);
  });

  it('sends a duplicated key once', async () => {
    const live = liveWith(allFound);
    const views = await live.getRequests(['ITS-1', 'ITS-1', 'ITS-1']);
    expect(views.map((v) => v.key)).toEqual(['ITS-1']);
    expect(bulkCalls()[0].body.issueIdsOrKeys).toEqual(['ITS-1']);
  });

  it('AC-11: keys the user cannot view or that no longer exist are left out of the answer', async () => {
    const live = liveWith((keys) => json({ expand: '', issues: keys.filter((k) => k === 'ITS-1').map((k) => fixtureIssue(k)), issueErrors: [] }));
    const views = await live.getRequests(['ITS-1', 'ITS-2', 'ITS-999']);
    expect(views.map((v) => v.key)).toEqual(['ITS-1']);
  });

  it('an issueErrors entry for one key does not fail the others', async () => {
    const live = liveWith(() =>
      json({ issues: [fixtureIssue('ITS-1'), fixtureIssue('ITS-3')], issueErrors: [{ issueIdsOrKeys: ['ITS-2'], errorMessage: 'not found' }] }),
    );
    const views = await live.getRequests(['ITS-1', 'ITS-2', 'ITS-3']);
    expect(views.map((v) => v.key)).toEqual(['ITS-1', 'ITS-3']);
  });

  it('a moved key is returned under its new key', async () => {
    const live = liveWith(() => json({ issues: [fixtureIssue('NEW-7')], issueErrors: [] }));
    const views = await live.getRequests(['OLD-7']);
    expect(views.map((v) => v.key)).toEqual(['NEW-7']);
  });

  it('reads status category, service desk flag, organizations and reporter from the fixture shape', async () => {
    const live = liveWith(() => json(requestFixture));
    const views = await live.getRequests(['ITS-1', 'ITS-2']);
    expect(views).toEqual([
      {
        key: 'ITS-1',
        projectKey: 'ITS',
        isServiceRequest: true,
        statusCategory: 'indeterminate',
        organizations: [{ id: '1', name: 'Fixture Organization One' }],
        reporterDisplayName: 'Fixture Reporter One',
      },
      {
        key: 'ITS-2',
        projectKey: 'ITS',
        isServiceRequest: true,
        statusCategory: 'done',
        organizations: [],
        reporterDisplayName: 'Fixture Reporter Two',
      },
    ]);
  });

  /** Bulk fetch answers `bulkStatus` as a whole; a single-issue read answers from `single`. Returns the single-issue paths asked. */
  const liveWithSingles = (
    bulkStatus: number,
    single: (key: string) => Response | Promise<Response>,
  ): { live: LiveJiraJsm; singlePaths: string[] } => {
    const singlePaths: string[] = [];
    hoisted.requestJira.mockImplementation(async (path: Route) => {
      if (path.value === '/rest/api/3/field') return json(fieldList);
      if (path.value === '/rest/api/3/issue/bulkfetch') return json({}, bulkStatus);
      const m = /^\/rest\/api\/3\/issue\/([A-Z]+-\d+)\?fields=(.*)$/.exec(path.value);
      if (!m) return json({}, 404);
      singlePaths.push(path.value);
      return single(m[1]);
    });
    return { live: new LiveJiraJsm({ store: new MemoryStore(), clock: () => 0 }), singlePaths };
  };

  it.each([400, 403, 404])('AC-11: a whole-call bulk %i falls back to one read per key and drops unreadable keys', async (status) => {
    const { live, singlePaths } = liveWithSingles(status, (key) =>
      key === 'ITS-2' ? json({}, 403) : key === 'ITS-3' ? json({}, 404) : json(fixtureIssue(key)),
    );
    const views = await live.getRequests(['ITS-1', 'ITS-2', 'ITS-3', 'ITS-4']);
    expect(views.map((v) => v.key)).toEqual(['ITS-1', 'ITS-4']);
    expect(singlePaths).toHaveLength(4);
    expect(decodeURIComponent(singlePaths[0])).toBe(`/rest/api/3/issue/ITS-1?fields=status,project,reporter,${ORG_FIELD}`);
    expect(views[0].isServiceRequest).toBe(true);
  });

  it('AC-11: the per-key fallback reads at most 5 keys at once', async () => {
    let running = 0;
    let peak = 0;
    const { live } = liveWithSingles(403, async (key) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return json(fixtureIssue(key));
    });
    expect(await live.getRequests(keysUpTo(20))).toHaveLength(20);
    expect(peak).toBe(5);
  });

  it('AC-11: only the chunk whose bulk call failed is read key by key', async () => {
    let bulk = 0;
    const singles: string[] = [];
    hoisted.requestJira.mockImplementation(async (path: Route, init?: { body?: string }) => {
      if (path.value === '/rest/api/3/field') return json(fieldList);
      if (path.value === '/rest/api/3/issue/bulkfetch') {
        const keys = (JSON.parse(init?.body ?? '{}') as { issueIdsOrKeys: string[] }).issueIdsOrKeys;
        return ++bulk === 1 ? allFound(keys) : json({}, 403);
      }
      const key = /issue\/([A-Z]+-\d+)\?/.exec(path.value)?.[1] ?? '';
      singles.push(key);
      return json(fixtureIssue(key));
    });
    const live = new LiveJiraJsm({ store: new MemoryStore(), clock: () => 0 });
    expect(await live.getRequests(keysUpTo(102))).toHaveLength(102);
    expect(singles).toEqual(['SUP-101', 'SUP-102']);
  });

  it('keeps the error mapping for a bulk 5xx, and a per-key error other than 403 or 404 still fails the read', async () => {
    await expect(liveWith(() => json({}, 503)).getRequests(['ITS-1'])).rejects.toBeInstanceOf(TransientApiError);
    await expect(liveWithSingles(400, () => json({}, 503)).live.getRequests(['ITS-1'])).rejects.toBeInstanceOf(TransientApiError);
    await expect(liveWithSingles(400, () => json({}, 400)).live.getRequests(['ITS-1'])).rejects.toBeInstanceOf(ApiError);
    await expect(liveWithSingles(403, () => json({}, 403)).live.getRequests(['ITS-1'])).resolves.toEqual([]);
  });

  it('passes the consent error through from a per-key read unchanged', async () => {
    const consent = Object.assign(new Error('consent'), { name: 'NEEDS_AUTHENTICATION_ERR' });
    const { live } = liveWithSingles(403, () => {
      throw consent;
    });
    await expect(live.getRequests(['ITS-1'])).rejects.toBe(consent);
  });

  it('fails the whole read when a later batch fails, and passes the consent error through', async () => {
    let call = 0;
    const failing = liveWith((keys) => (++call === 2 ? json({}, 503) : allFound(keys)));
    await expect(failing.getRequests(keysUpTo(150))).rejects.toBeInstanceOf(TransientApiError);
    hoisted.requestJira.mockReset();
    const consent = Object.assign(new Error('consent'), { name: 'NEEDS_AUTHENTICATION_ERR' });
    const live = liveWith(() => {
      throw consent;
    });
    await expect(live.getRequests(['ITS-1'])).rejects.toBe(consent);
  });
});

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
import { LiveJiraJsm } from '../../src/adapters/live/jira-jsm-live';
import { ApiError, NotVisibleError, TransientApiError } from '../../src/ports/jira-jsm';
import { ORG_FIELD_CACHE_KEY, MemoryStore } from '../../src/storage/kv';
import fieldList from './fixtures/field-list.json';
import bugFixture from './fixtures/issue-bug.json';
import requestFixture from './fixtures/issue-bulkfetch.json';
import jsmInfo from './fixtures/jsm-info-200.json';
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

  const issueBody = (issue: FakeIssue, wanted: string[]): unknown => {
    const project = data.projects.find((p) => p.key === issue.projectKey);
    const requestTemplate = requestFixture.issues[0];
    const all: Record<string, unknown> = {
      summary: issue.summary,
      priority: issue.priorityName ? { id: '3', name: issue.priorityName } : null,
      project: { key: issue.projectKey, name: project?.name ?? '', projectTypeKey: project?.type ?? 'software' },
      issuelinks: linksOf(issue.key),
      status: {
        name: issue.statusName ?? 'Open',
        statusCategory: { key: issue.statusCategory ?? 'new', name: 'x' },
      },
      reporter: { accountId: 'fixture-account-1', displayName: issue.reporterDisplayName ?? null },
      [ORG_FIELD]: (issue.organizations ?? []).map((o) => ({ id: o.id, name: o.name })),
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

  it('getJsmStatus maps 404 to missing and reads the info path', async () => {
    const calls: string[] = [];
    expect(await makeLive('jsm-missing', calls).getJsmStatus()).toBe('missing');
    expect(calls).toEqual(['/rest/servicedeskapi/info']);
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

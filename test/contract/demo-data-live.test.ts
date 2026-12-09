import { beforeEach, describe, expect, it, vi } from 'vitest';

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
import { LiveDemoData } from '../../src/adapters/live/demo-data-live';
import { ApiError, NotVisibleError } from '../../src/ports/jira-jsm';
import { MemoryStore } from '../../src/storage/kv';
import fieldList from './fixtures/field-list.json';
import issueProperties from './fixtures/issue-properties.json';
import organizationCreate from './fixtures/organization-create.json';
import requestCreate from './fixtures/request-create.json';
import { runDemoDataContract } from './demo-data.contract';

const ORG_FIELD = 'customfield_10002';
const SERVICE_DESK_ID = '1';

type Init = { method?: string; body?: string; headers?: Record<string, string> };
interface MockIssue {
  key: string;
  projectKey: string;
  summary: string;
  priority: string | null;
  labels: string[];
  orgIds: string[];
  property?: unknown;
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const noContent = (status = 204): Response => new Response(null, { status });

interface MockOptions {
  /** Statuses the next POST /rest/api/3/issue with a priority answers with. */
  priorityRejected?: boolean;
  transitions?: { id: string; name: string }[];
  organizationPages?: { id: string; name: string }[][];
  requestTypes?: { id: string; required: string[] }[];
  issueTypes?: { id: string; name: string; subtask: boolean }[];
  priorities?: string[];
}

/** A small stateful Jira that answers the write paths recorded in the S8 fixtures. */
function jiraWithWrites(options: MockOptions = {}) {
  const issues = new Map<string, MockIssue>();
  const orgs = new Map<string, string>();
  const counters: Record<string, number> = { ENG: 100, SUP: 0 };
  const calls: { method: string; path: string; body: unknown }[] = [];
  const projects = [
    { key: 'ENG', name: 'Engineering', projectTypeKey: 'software' },
    { key: 'SUP', name: 'Support', projectTypeKey: 'service_desk' },
  ];
  const requestTypes = options.requestTypes ?? [
    { id: 'rt-0', required: ['summary', 'email'] },
    { id: 'rt-1', required: ['summary', 'description'] },
  ];
  const issueTypes = options.issueTypes ?? [
    { id: '10000', name: 'Task', subtask: false },
    { id: '10001', name: 'Bug', subtask: false },
    { id: '10002', name: 'Sub-task', subtask: true },
  ];
  const priorities = options.priorities ?? ['Highest', 'High', 'Medium', 'Low', 'Lowest'];
  let nextOrg = 4;

  const addIssue = (projectKey: string, summary: string, priority: string | null): MockIssue => {
    counters[projectKey] += 1;
    const issue: MockIssue = {
      key: `${projectKey}-${counters[projectKey]}`,
      projectKey,
      summary,
      priority,
      labels: [],
      orgIds: [],
    };
    issues.set(issue.key, issue);
    return issue;
  };

  const handler = async (path: Route, init: Init = {}): Promise<Response> => {
    const url = new URL(path.value, 'https://example.atlassian.net');
    const method = init.method ?? 'GET';
    const body: unknown = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, path: url.pathname + url.search, body });
    const p = url.pathname;

    if (p === '/rest/api/3/mypermissions') {
      return json({ permissions: { ADMINISTER: { key: 'ADMINISTER', havePermission: true } } });
    }
    if (p === '/rest/api/3/project/search') {
      return json({ isLast: true, values: [...projects].reverse() });
    }
    const projectMatch = /^\/rest\/api\/3\/project\/([A-Z0-9_]+)$/.exec(p);
    if (projectMatch) {
      const project = projects.find((x) => x.key === projectMatch[1]);
      return project ? json(project) : json({}, 404);
    }
    const metaMatch = /^\/rest\/api\/3\/issue\/createmeta\/([A-Z0-9_]+)\/issuetypes$/.exec(p);
    if (metaMatch) return json({ issueTypes });
    if (p === '/rest/api/3/priority') return json(priorities.map((name) => ({ name })));
    if (p === '/rest/api/3/field') return json(fieldList);

    if (p === '/rest/api/3/issue' && method === 'POST') {
      const fields = (body as { fields: { project: { key: string }; summary: string; priority?: { name: string } } })
        .fields;
      if (fields.priority && options.priorityRejected) return json({ errors: { priority: 'no' } }, 400);
      const issue = addIssue(fields.project.key, fields.summary, fields.priority?.name ?? null);
      return json({ id: '1', key: issue.key }, 201);
    }
    if (p === '/rest/servicedeskapi/request' && method === 'POST') {
      const sent = body as { requestFieldValues: { summary: string } };
      const issue = addIssue('SUP', sent.requestFieldValues.summary, null);
      return json({ ...requestCreate, issueKey: issue.key }, 201);
    }
    const issueMatch = /^\/rest\/api\/3\/issue\/([A-Z0-9_]+-\d+)$/.exec(p);
    if (issueMatch) {
      const issue = issues.get(issueMatch[1]);
      if (!issue) return json({}, 404);
      if (method === 'PUT') {
        const sent = body as { update?: { labels: { add: string }[] }; fields?: Record<string, number[]> };
        issue.labels.push(...(sent.update?.labels.map((l) => l.add) ?? []));
        if (sent.fields?.[ORG_FIELD]) issue.orgIds = sent.fields[ORG_FIELD].map(String);
        return noContent();
      }
      const project = projects.find((x) => x.key === issue.projectKey);
      return json({
        key: issue.key,
        fields: {
          summary: issue.summary,
          priority: issue.priority ? { name: issue.priority } : null,
          project: { key: issue.projectKey, projectTypeKey: project?.projectTypeKey },
          issuelinks: [],
          status: { name: 'Open', statusCategory: { key: 'new' } },
          reporter: { accountId: 'fixture-account-1', displayName: 'Fixture Admin' },
          [ORG_FIELD]: issue.orgIds.map((id) => ({ id, name: orgs.get(id) ?? '' })),
        },
      });
    }
    const propertyMatch = /^\/rest\/api\/3\/issue\/([A-Z0-9_]+-\d+)\/properties\/churnshield-seed$/.exec(p);
    if (propertyMatch && method === 'PUT') {
      const issue = issues.get(propertyMatch[1]);
      if (!issue) return json({}, 404);
      issue.property = body;
      return json(issueProperties, 200);
    }

    if (p === '/rest/servicedeskapi/organization' && method === 'POST') {
      const id = String(nextOrg);
      nextOrg += 1;
      orgs.set(id, (body as { name: string }).name);
      return json({ ...organizationCreate, id, name: (body as { name: string }).name }, 201);
    }
    if (p === '/rest/servicedeskapi/organization' && method === 'GET') {
      const pages = options.organizationPages;
      if (pages) {
        const start = Number(url.searchParams.get('start') ?? '0');
        const index = Math.floor(start / (pages[0]?.length || 1));
        return json({ start, isLastPage: index >= pages.length - 1, values: pages[index] ?? [] });
      }
      return json({ isLastPage: true, values: [...orgs].map(([id, name]) => ({ id, name })) });
    }
    if (p === `/rest/servicedeskapi/servicedesk/${SERVICE_DESK_ID}/organization` && method === 'POST') {
      return noContent();
    }
    const typesMatch = /^\/rest\/servicedeskapi\/servicedesk\/(\w+)\/requesttype$/.exec(p);
    if (typesMatch) {
      if (typesMatch[1] !== SERVICE_DESK_ID) return json({}, 404);
      return json({ isLastPage: true, values: requestTypes.map((t) => ({ id: t.id })) });
    }
    const fieldsMatch = /^\/rest\/servicedeskapi\/servicedesk\/(\w+)\/requesttype\/([\w-]+)\/field$/.exec(p);
    if (fieldsMatch) {
      const type = requestTypes.find((t) => t.id === fieldsMatch[2]);
      if (!type) return json({}, 404);
      return json({
        requestTypeFields: [
          ...type.required.map((fieldId) => ({ fieldId, required: true })),
          { fieldId: 'labels', required: false },
        ],
      });
    }
    const commentMatch = /^\/rest\/servicedeskapi\/request\/([A-Z0-9_]+-\d+)\/comment$/.exec(p);
    if (commentMatch && method === 'POST') {
      return issues.has(commentMatch[1]) ? json({ id: '1' }, 201) : json({}, 404);
    }
    const transitionMatch = /^\/rest\/servicedeskapi\/request\/([A-Z0-9_]+-\d+)\/transition$/.exec(p);
    if (transitionMatch) {
      if (!issues.has(transitionMatch[1])) return json({}, 404);
      if (method === 'POST') return noContent();
      return json({ values: options.transitions ?? [{ id: '11', name: 'Escalate' }] });
    }
    return json({}, 404);
  };
  return { handler, issues, orgs, calls };
}

function makeLive(options: MockOptions = {}) {
  const mock = jiraWithWrites(options);
  hoisted.requestJira.mockImplementation(mock.handler);
  const live = new LiveDemoData({ store: new MemoryStore(), clock: () => Date.UTC(2026, 11, 15, 10) });
  return { live, ...mock };
}

beforeEach(() => {
  hoisted.requestJira.mockReset();
  hoisted.asApp.mockReset();
  vi.mocked(api.asUser).mockClear();
});

runDemoDataContract('live adapter replaying fixtures', () => makeLive().live, [
  'isSiteAdmin',
  'listCreatableProjects',
  'findRequestType',
  'findBugIssueType',
  'findPriority',
  'createBug',
  'createRequest',
  'setSeedMarkers',
  'createOrganization',
  'addPublicComment',
  'moveToWaitingForCustomer',
]);

const seedRequest = (live: LiveDemoData, summary = 'Seeded request') =>
  live.createRequest({ serviceDeskId: SERVICE_DESK_ID, requestTypeId: 'rt-1', summary, description: 'text' });

describe('live DemoDataPort runs as the current user (AC-51)', () => {
  it('uses asUser for every call and never asApp', async () => {
    const { live } = makeLive();
    await live.isSiteAdmin();
    await live.listCreatableProjects();
    await live.findRequestType(SERVICE_DESK_ID);
    await live.findBugIssueType('ENG');
    await live.findPriority(['Low']);
    const key = await seedRequest(live);
    const org = await live.createOrganization('Acme Analytics [demo]', SERVICE_DESK_ID);
    await live.findOrganizationByName('Acme Analytics [demo]');
    await live.setSeedMarkers(key, { seedId: 's1', itemId: 'L1', organizationId: org.id });
    await live.addPublicComment(key, 'Thanks, we are investigating.');
    await live.moveToWaitingForCustomer(key);
    expect(hoisted.requestJira.mock.calls.length).toBeGreaterThan(10);
    expect(vi.mocked(api.asUser)).toHaveBeenCalledTimes(hoisted.requestJira.mock.calls.length);
    expect(hoisted.asApp).not.toHaveBeenCalled();
  });
});

describe('reads', () => {
  it('isSiteAdmin asks for the ADMINISTER permission', async () => {
    const { live, calls } = makeLive();
    await live.isSiteAdmin();
    expect(calls[0].path).toBe('/rest/api/3/mypermissions?permissions=ADMINISTER');
  });

  it('isSiteAdmin is false when the permission is not held', async () => {
    hoisted.requestJira.mockResolvedValue(
      json({ permissions: { ADMINISTER: { key: 'ADMINISTER', havePermission: false } } }),
    );
    const live = new LiveDemoData({ store: new MemoryStore(), clock: () => 0 });
    expect(await live.isSiteAdmin()).toBe(false);
  });

  it('listCreatableProjects asks for projects the user can create in and sorts by name', async () => {
    const { live, calls } = makeLive();
    expect(await live.listCreatableProjects()).toEqual([{ key: 'ENG', name: 'Engineering' }]);
    expect(calls[0].path).toContain('action=create');
  });

  it('findRequestType skips types with other required fields and returns null when none fits', async () => {
    const { live } = makeLive();
    expect(await live.findRequestType(SERVICE_DESK_ID)).toBe('rt-1');
    const none = makeLive({ requestTypes: [{ id: 'rt-0', required: ['summary', 'email'] }] });
    expect(await none.live.findRequestType(SERVICE_DESK_ID)).toBeNull();
  });

  it('findBugIssueType prefers Bug, else the first standard type, and never returns a sub-task', async () => {
    expect(await makeLive().live.findBugIssueType('ENG')).toEqual({ id: '10001', name: 'Bug' });
    const noBug = makeLive({
      issueTypes: [
        { id: '1', name: 'Sub-task', subtask: true },
        { id: '2', name: 'Story', subtask: false },
        { id: '3', name: 'Task', subtask: false },
      ],
    });
    expect(await noBug.live.findBugIssueType('ENG')).toEqual({ id: '2', name: 'Story' });
  });

  it('findBugIssueType returns null for an unknown project', async () => {
    expect(await makeLive().live.findBugIssueType('NOPE')).toBeNull();
  });

  it('findPriority tries the names in order, case-insensitively, and returns the site spelling', async () => {
    const { live } = makeLive({ priorities: ['Highest', 'LOWEST', 'Medium'] });
    expect(await live.findPriority(['Low', 'Lowest', 'Minor'])).toBe('LOWEST');
    expect(await live.findPriority(['Low', 'Minor'])).toBeNull();
  });

  it('findOrganizationByName reads every page and matches the exact name', async () => {
    const { live } = makeLive({
      organizationPages: [
        [{ id: '1', name: 'Other' }, { id: '2', name: 'Acme Analytics [demo] 2' }],
        [{ id: '3', name: 'Acme Analytics [demo]' }],
      ],
    });
    expect(await live.findOrganizationByName('Acme Analytics [demo]')).toEqual({
      id: '3',
      name: 'Acme Analytics [demo]',
    });
    expect(await live.findOrganizationByName('Missing')).toBeUndefined();
  });
});

describe('writes', () => {
  it('createBug sends the priority, and no priority when the name is null', async () => {
    const { live, issues } = makeLive();
    const withPriority = await live.createBug({
      projectKey: 'ENG', issueTypeId: '10001', summary: 'Bug', description: 'text', priorityName: 'Low',
    });
    const without = await live.createBug({
      projectKey: 'ENG', issueTypeId: '10001', summary: 'Bug', description: 'text', priorityName: null,
    });
    expect(issues.get(withPriority)?.priority).toBe('Low');
    expect(issues.get(without)?.priority).toBeNull();
  });

  it('createBug sends the description as an Atlassian document', async () => {
    const { live, calls } = makeLive();
    await live.createBug({
      projectKey: 'ENG', issueTypeId: '10001', summary: 'Bug', description: 'Hello', priorityName: null,
    });
    const sent = calls[0].body as { fields: { description: { type: string; content: unknown[] } } };
    expect(sent.fields.description.type).toBe('doc');
  });

  it('createBug creates the bug without a priority when the project rejects the field', async () => {
    const { live, issues } = makeLive({ priorityRejected: true });
    const key = await live.createBug({
      projectKey: 'ENG', issueTypeId: '10001', summary: 'Bug', description: 'text', priorityName: 'Low',
    });
    expect(issues.get(key)?.priority).toBeNull();
  });

  it('createRequest posts the summary and description as request field values', async () => {
    const { live, calls } = makeLive();
    await seedRequest(live, 'Users stuck in a login redirect loop');
    expect(calls[0].path).toBe('/rest/servicedeskapi/request');
    expect(calls[0].body).toEqual({
      serviceDeskId: SERVICE_DESK_ID,
      requestTypeId: 'rt-1',
      requestFieldValues: { summary: 'Users stuck in a login redirect loop', description: 'text' },
    });
  });

  it('setSeedMarkers adds both labels, the seed property and the numeric organization id', async () => {
    const { live, issues } = makeLive();
    const key = await seedRequest(live);
    await live.setSeedMarkers(key, { seedId: 'seed-1', itemId: 'L1', organizationId: '7' });
    const issue = issues.get(key);
    expect(issue?.labels).toEqual(['churnshield-demo', 'churnshield-demo-L1']);
    expect(issue?.property).toEqual({ seedId: 'seed-1', itemId: 'L1' });
    expect(issue?.orgIds).toEqual(['7']);
  });

  it('setSeedMarkers leaves the Organizations field alone when no organization is given', async () => {
    const { live, calls } = makeLive();
    const key = await seedRequest(live);
    await live.setSeedMarkers(key, { seedId: 'seed-1', itemId: 'U4' });
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(2);
    expect(calls.some((c) => c.path === '/rest/api/3/field')).toBe(false);
  });

  it('createOrganization creates the organization, then adds it to the service desk, with JSON headers', async () => {
    const { live, calls } = makeLive();
    const org = await live.createOrganization('Globex Retail [demo]', SERVICE_DESK_ID);
    expect(org).toEqual({ id: '4', name: 'Globex Retail [demo]' });
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'POST /rest/servicedeskapi/organization',
      `POST /rest/servicedeskapi/servicedesk/${SERVICE_DESK_ID}/organization`,
    ]);
    expect(calls[1].body).toEqual({ organizationId: 4 });
    const headers = hoisted.requestJira.mock.calls.map(([, init]) => (init as Init).headers);
    expect(headers.every((h) => h?.['Content-Type'] === 'application/json' && h.Accept === 'application/json')).toBe(
      true,
    );
  });

  it('addPublicComment posts a public comment and maps an unknown request to NotVisibleError', async () => {
    const { live, calls } = makeLive();
    const key = await seedRequest(live);
    await live.addPublicComment(key, 'Thanks, we are investigating.');
    expect(calls.at(-1)?.body).toEqual({ body: 'Thanks, we are investigating.', public: true });
    await expect(live.addPublicComment('SUP-9999', 'x')).rejects.toBeInstanceOf(NotVisibleError);
  });

  it('moveToWaitingForCustomer returns false and posts nothing when the transition is absent', async () => {
    const { live, calls } = makeLive();
    const key = await seedRequest(live);
    expect(await live.moveToWaitingForCustomer(key)).toBe(false);
    expect(calls.filter((c) => c.method === 'POST' && c.path.endsWith('/transition'))).toHaveLength(0);
  });

  it('moveToWaitingForCustomer posts the transition id when available', async () => {
    const { live, calls } = makeLive({
      transitions: [{ id: '11', name: 'Escalate' }, { id: '41', name: 'Waiting for customer' }],
    });
    const key = await seedRequest(live);
    expect(await live.moveToWaitingForCustomer(key)).toBe(true);
    expect(calls.at(-1)?.body).toEqual({ id: '41' });
  });

  it('maps a rejected write to ApiError with the status', async () => {
    hoisted.requestJira.mockResolvedValue(json({ message: 'jane@example.com' }, 400));
    const live = new LiveDemoData({ store: new MemoryStore(), clock: () => 0 });
    const error = await live.addPublicComment('SUP-1', 'x').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).message).not.toContain('jane');
  });
});

describe('methods left for the next part', () => {
  it('reject with "not implemented"', async () => {
    const { live } = makeLive();
    await expect(live.readSeedEvidence('SUP-1')).rejects.toThrow('not implemented');
    await expect(live.findBySeedLabel()).rejects.toThrow('not implemented');
    await expect(live.findBySummary('SUP', 'x', 0)).rejects.toThrow('not implemented');
    await expect(live.countOrganizationUsers('1')).rejects.toThrow('not implemented');
    await expect(live.deleteOrganization('1')).rejects.toThrow('not implemented');
    await expect(live.deleteIssue('SUP-1')).rejects.toThrow('not implemented');
  });
});

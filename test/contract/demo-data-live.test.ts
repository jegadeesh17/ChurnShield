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
import { LiveDemoData, jqlString } from '../../src/adapters/live/demo-data-live';
import { ApiError, MarkersRejectedError, NotVisibleError, TransientApiError } from '../../src/ports/jira-jsm';
import { MemoryStore } from '../../src/storage/kv';
import fieldList from './fixtures/field-list.json';
import issueSeedEvidence from './fixtures/issue-seed-evidence.json';
import issueProperties from './fixtures/issue-properties.json';
import organizationCreate from './fixtures/organization-create.json';
import requestCreate from './fixtures/request-create.json';
import { runDemoDataContract } from './demo-data.contract';

const ORG_FIELD = 'customfield_10002';
const SERVICE_DESK_ID = '1';
/** 2026-12-15T10:00:00Z in the form Jira returns. */
const CREATED = '2026-12-15T05:00:00.000-0500';

type Init = { method?: string; body?: string; headers?: Record<string, string> };
interface MockIssue {
  key: string;
  projectKey: string;
  summary: string;
  priority: string | null;
  labels: string[];
  orgIds: string[];
  property?: unknown;
  created: string;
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
  /** The priorities the site has, in the order and with the ids Jira gives them. */
  priorities?: { id: string; name: string }[];
  /** Statuses the PUT of a priority answers with: the edit is rejected when set. */
  priorityEditRejected?: boolean;
  searchPageSize?: number;
  /** Status the label write answers with, as a project whose screens have no labels field does (400). */
  labelsStatus?: number;
  /** Status the Organizations field write answers with. */
  organizationsStatus?: number;
  organizationUsers?: Record<string, number>;
  userPageSize?: number;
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
  const priorities = options.priorities ?? [
    { id: '1', name: 'Highest' },
    { id: '2', name: 'High' },
    { id: '3', name: 'Medium' },
    { id: '4', name: 'Low' },
    { id: '5', name: 'Lowest' },
  ];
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
      created: CREATED,
    };
    issues.set(issue.key, issue);
    return issue;
  };

  const issueBodyOf = (issue: MockIssue): unknown => {
    const project = projects.find((x) => x.key === issue.projectKey);
    return {
      key: issue.key,
      fields: {
        summary: issue.summary,
        priority: issue.priority ? { name: issue.priority } : null,
        project: { ...issueSeedEvidence.fields.project, key: issue.projectKey, projectTypeKey: project?.projectTypeKey },
        issuelinks: [],
        status: { name: 'Open', statusCategory: { key: 'new' } },
        reporter: issueSeedEvidence.fields.reporter,
        created: issue.created,
        [ORG_FIELD]: issue.orgIds.map((id) => ({ id, name: orgs.get(id) ?? '' })),
      },
    };
  };

  const handler = async (path: Route, init: Init = {}): Promise<Response> => {
    const url = new URL(path.value, 'https://example.atlassian.net');
    const method = init.method ?? 'GET';
    const body: unknown = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, path: url.pathname + url.search, body });
    const p = url.pathname;

    if (p === '/rest/api/3/mypermissions') {
      const projectKey = url.searchParams.get('projectKey');
      if (projectKey !== null) {
        if (!projects.some((x) => x.key === projectKey)) return json({}, 404);
        return json({ permissions: { BROWSE_PROJECTS: { key: 'BROWSE_PROJECTS', havePermission: true } } });
      }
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
    if (p === '/rest/api/3/priority') return json(priorities.map((priority) => ({ ...priority })));
    if (p === '/rest/api/3/field') return json(fieldList);

    if (p === '/rest/api/3/issue' && method === 'POST') {
      const fields = (body as { fields: { project: { key: string }; summary: string; priority?: { id: string } } })
        .fields;
      if (fields.priority && options.priorityRejected) return json({ errors: { priority: 'no' } }, 400);
      const sentName = priorities.find((priority) => priority.id === fields.priority?.id)?.name;
      const issue = addIssue(fields.project.key, fields.summary, sentName ?? null);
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
      if (method === 'DELETE') {
        issues.delete(issue.key);
        return noContent();
      }
      if (method === 'PUT') {
        const sent = body as { update?: { labels: { add: string }[] }; fields?: Record<string, number[] | { id: string }> };
        const priorityEdit = sent.fields?.priority as { id: string } | undefined;
        if (priorityEdit) {
          if (options.priorityEditRejected) return json({ errors: { priority: 'no' } }, 400);
          const name = priorities.find((priority) => priority.id === priorityEdit.id)?.name;
          if (name === undefined) return json({ errors: { priority: 'unknown' } }, 400);
          issue.priority = name;
          return noContent();
        }
        if (sent.update?.labels && options.labelsStatus !== undefined) return json({ errors: { labels: 'no' } }, options.labelsStatus);
        if (sent.fields?.[ORG_FIELD] && options.organizationsStatus !== undefined) {
          return json({ errors: { [ORG_FIELD]: 'no' } }, options.organizationsStatus);
        }
        issue.labels.push(...(sent.update?.labels.map((l) => l.add) ?? []));
        if (sent.fields?.[ORG_FIELD]) issue.orgIds = (sent.fields[ORG_FIELD] as number[]).map(String);
        return noContent();
      }
      return json(issueBodyOf(issue));
    }
    if (p === '/rest/api/3/issue/bulkfetch' && method === 'POST') {
      const keys = (body as { issueIdsOrKeys: string[] }).issueIdsOrKeys;
      return json({ issues: keys.flatMap((key) => (issues.has(key) ? [issueBodyOf(issues.get(key)!)] : [])), issueErrors: [] });
    }
    const propertyMatch = /^\/rest\/api\/3\/issue\/([A-Z0-9_]+-\d+)\/properties\/churnshield-seed$/.exec(p);
    if (propertyMatch && method === 'GET') {
      const issue = issues.get(propertyMatch[1]);
      if (!issue || issue.property === undefined) return json({}, 404);
      return json({ key: 'churnshield-seed', value: issue.property });
    }
    if (propertyMatch && method === 'PUT') {
      const issue = issues.get(propertyMatch[1]);
      if (!issue) return json({}, 404);
      issue.property = body;
      return json(issueProperties, 200);
    }

    if (p === '/rest/api/3/search/jql' && method === 'POST') {
      const search = body as { jql: string; nextPageToken?: string };
      const matches = [...issues.values()].filter((issue) =>
        search.jql.includes('labels = "churnshield-demo"')
          ? issue.labels.includes('churnshield-demo')
          : search.jql.includes('project = "' + issue.projectKey + '"'),
      );
      const size = options.searchPageSize ?? matches.length;
      const from = Number(search.nextPageToken ?? '0');
      const page = matches.slice(from, from + Math.max(size, 1));
      return json({
        issues: page.map((i) => ({ key: i.key, fields: { summary: i.summary, created: i.created } })),
        ...(from + page.length < matches.length ? { nextPageToken: String(from + page.length) } : {}),
      });
    }
    const orgMatch = /^\/rest\/servicedeskapi\/organization\/(\d+)$/.exec(p);
    if (orgMatch && method === 'DELETE') {
      if (!orgs.has(orgMatch[1])) return json({}, 404);
      orgs.delete(orgMatch[1]);
      return noContent();
    }
    const orgUsersMatch = /^\/rest\/servicedeskapi\/organization\/(\d+)\/user$/.exec(p);
    if (orgUsersMatch) {
      if (!orgs.has(orgUsersMatch[1])) return json({}, 404);
      const total = options.organizationUsers?.[orgUsersMatch[1]] ?? 0;
      const size = options.userPageSize ?? Math.max(total, 1);
      const start = Number(url.searchParams.get('start') ?? '0');
      const values = Array.from({ length: Math.max(0, Math.min(size, total - start)) }, (_, n) => ({
        accountId: 'fixture-account-' + String(start + n + 2),
      }));
      return json({ start, isLastPage: start + values.length >= total, values });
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

runDemoDataContract('live adapter replaying fixtures', () => makeLive().live);


const seedRequest = (live: LiveDemoData, summary = 'Seeded request') =>
  live.createRequest({ serviceDeskId: SERVICE_DESK_ID, requestTypeId: 'rt-1', summary, description: 'text' });

describe('live DemoDataPort runs as the current user (AC-51)', () => {
  it('uses asUser for every call and never asApp', async () => {
    const { live } = makeLive();
    await live.isSiteAdmin();
    await live.canBrowseProject('ENG');
    await live.listCreatableProjects();
    await live.findRequestType(SERVICE_DESK_ID);
    await live.findBugIssueType('ENG');
    await live.findPriority(['Low'], ['4', '5']);
    const key = await seedRequest(live);
    const org = await live.createOrganization('Acme Analytics [demo]', SERVICE_DESK_ID);
    await live.findOrganizationByName('Acme Analytics [demo]');
    await live.setSeedMarkers(key, { seedId: 's1', itemId: 'U1', organizationId: org.id });
    await live.addPublicComment(key, 'Thanks, we are investigating.');
    await live.moveToWaitingForCustomer(key);
    await live.readSeedEvidence(key);
    await live.findBySeedLabel();
    await live.findBySummary('SUP', 'Seeded request', 0);
    await live.findBySummary('SUP', 'Seeded request', 0, 'any');
    await live.countOrganizationUsers(org.id);
    await live.deleteOrganization(org.id);
    await live.setPriority(key, '4');
    await live.deleteIssue(key);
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

  it('AC-82: canBrowseProject asks for BROWSE_PROJECTS on the project and is true when it is held', async () => {
    const { live, calls } = makeLive();
    expect(await live.canBrowseProject('ENG')).toBe(true);
    expect(calls[0].path).toBe('/rest/api/3/mypermissions?projectKey=ENG&permissions=BROWSE_PROJECTS');
  });

  it('AC-82: canBrowseProject is false when the permission is not held', async () => {
    hoisted.requestJira.mockResolvedValue(
      json({ permissions: { BROWSE_PROJECTS: { key: 'BROWSE_PROJECTS', havePermission: false } } }),
    );
    const live = new LiveDemoData({ store: new MemoryStore(), clock: () => 0 });
    expect(await live.canBrowseProject('ENG')).toBe(false);
  });

  it('AC-82: canBrowseProject is false for a project that answers 404 or 403 and for a body without the permission', async () => {
    const { live } = makeLive();
    expect(await live.canBrowseProject('GONE')).toBe(false);
    hoisted.requestJira.mockResolvedValueOnce(json({}, 403));
    expect(await live.canBrowseProject('ENG')).toBe(false);
    hoisted.requestJira.mockResolvedValueOnce(json({ permissions: {} }));
    expect(await live.canBrowseProject('ENG')).toBe(false);
  });

  it('AC-82: canBrowseProject does not read a server error or a rate limit as "cannot see"', async () => {
    const { live } = makeLive();
    hoisted.requestJira.mockResolvedValueOnce(json({}, 500));
    await expect(live.canBrowseProject('ENG')).rejects.toBeInstanceOf(TransientApiError);
    hoisted.requestJira.mockResolvedValueOnce(json({}, 400));
    await expect(live.canBrowseProject('ENG')).rejects.toBeInstanceOf(ApiError);
  });

  it('AC-82: the consent error from the permission read passes through canBrowseProject unchanged', async () => {
    const consent = Object.assign(new Error('consent'), { name: 'NEEDS_AUTHENTICATION_ERR' });
    hoisted.requestJira.mockRejectedValueOnce(consent);
    const live = new LiveDemoData({ store: new MemoryStore(), clock: () => 0 });
    await expect(live.canBrowseProject('ENG')).rejects.toBe(consent);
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

  const site = (...pairs: [string, string][]) => pairs.map(([id, name]) => ({ id, name }));

  it('findPriority tries the names in order, case-insensitively, and returns the site spelling and id', async () => {
    const { live } = makeLive({ priorities: site(['1', 'Highest'], ['5', 'LOWEST'], ['3', 'Medium']) });
    expect(await live.findPriority(['Low', 'Lowest', 'Minor'], [])).toEqual({ id: '5', name: 'LOWEST' });
    expect(await live.findPriority(['Low', 'Minor'], [])).toBeNull();
  });

  it('AC-73: findPriority falls back to the first listed id the site has when no name matches', async () => {
    const renamed = makeLive({
      priorities: site(['1', 'Höchste'], ['2', 'Hoch'], ['3', 'Mittel'], ['4', 'Niedrig'], ['5', 'Niedrigste']),
    });
    expect(await renamed.live.findPriority(['Low', 'Lowest', 'Minor', 'Trivial'], ['4', '5'])).toEqual({
      id: '4',
      name: 'Niedrig',
    });
    const onlyFive = makeLive({ priorities: site(['1', 'Höchste'], ['2', 'Hoch'], ['3', 'Mittel'], ['5', 'Niedrigste']) });
    expect(await onlyFive.live.findPriority(['Low', 'Lowest', 'Minor', 'Trivial'], ['4', '5'])).toEqual({
      id: '5',
      name: 'Niedrigste',
    });
  });

  it('AC-73: findPriority prefers a name match over a fallback id, and returns null when neither exists', async () => {
    const named = makeLive({ priorities: site(['1', 'Höchste'], ['4', 'Mittel'], ['7', 'Minor']) });
    expect(await named.live.findPriority(['Low', 'Lowest', 'Minor', 'Trivial'], ['4', '5'])).toEqual({
      id: '7',
      name: 'Minor',
    });
    const neither = makeLive({ priorities: site(['1', 'Höchste'], ['2', 'Hoch'], ['3', 'Mittel']) });
    expect(await neither.live.findPriority(['Low', 'Lowest', 'Minor', 'Trivial'], ['4', '5'])).toBeNull();
  });

  it('findPriority skips site entries without an id or a name instead of failing', async () => {
    hoisted.requestJira.mockResolvedValue(json([{ name: 'Low' }, { id: '4' }, null, { id: '5', name: 'Lowest' }]));
    const live = new LiveDemoData({ store: new MemoryStore(), clock: () => 0 });
    expect(await live.findPriority(['Low'], ['4', '5'])).toEqual({ id: '5', name: 'Lowest' });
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

  it('listOrganizations reads every page and returns each organization with an id and a name', async () => {
    const { live } = makeLive({
      organizationPages: [
        [{ id: '1', name: 'Other' }, { id: '2', name: 'Acme Analytics [demo] 2' }],
        [{ id: '3', name: 'Acme Analytics [demo]' }],
      ],
    });
    expect(await live.listOrganizations()).toEqual([
      { id: '1', name: 'Other' },
      { id: '2', name: 'Acme Analytics [demo] 2' },
      { id: '3', name: 'Acme Analytics [demo]' },
    ]);
  });
});

describe('writes', () => {
  it('AC-73: createBug sends the priority as { id } and no priority when it is null', async () => {
    const { live, issues, calls } = makeLive();
    const withPriority = await live.createBug({
      projectKey: 'ENG', issueTypeId: '10001', summary: 'Bug', description: 'text', priority: { id: '4', name: 'Low' },
    });
    const sent = calls[0].body as { fields: { priority?: unknown } };
    expect(sent.fields.priority).toEqual({ id: '4' });
    const without = await live.createBug({
      projectKey: 'ENG', issueTypeId: '10001', summary: 'Bug', description: 'text', priority: null,
    });
    const sentWithout = calls[calls.length - 1].body as { fields: Record<string, unknown> };
    expect('priority' in sentWithout.fields).toBe(false);
    expect(issues.get(withPriority)?.priority).toBe('Low');
    expect(issues.get(without)?.priority).toBeNull();
  });

  it('createBug sends the description as an Atlassian document', async () => {
    const { live, calls } = makeLive();
    await live.createBug({
      projectKey: 'ENG', issueTypeId: '10001', summary: 'Bug', description: 'Hello', priority: null,
    });
    const sent = calls[0].body as { fields: { description: { type: string; content: unknown[] } } };
    expect(sent.fields.description.type).toBe('doc');
  });

  it('createBug creates the bug without a priority when the project rejects the field', async () => {
    const { live, issues } = makeLive({ priorityRejected: true });
    const key = await live.createBug({
      projectKey: 'ENG', issueTypeId: '10001', summary: 'Bug', description: 'text', priority: { id: '4', name: 'Low' },
    });
    expect(issues.get(key)?.priority).toBeNull();
  });

  it('setPriority sends PUT /issue/{key} with fields.priority.id and nothing else', async () => {
    const { live, calls, issues } = makeLive();
    const key = await live.createBug({
      projectKey: 'ENG', issueTypeId: '10001', summary: 'Bug', description: 'text', priority: { id: '2', name: 'High' },
    });
    await live.setPriority(key, '4');
    const edit = calls.find((c) => c.method === 'PUT' && c.path === `/rest/api/3/issue/${key}`);
    expect(edit?.body).toEqual({ fields: { priority: { id: '4' } } });
    expect(issues.get(key)?.priority).toBe('Low');
  });

  it('setPriority throws ApiError when the project rejects the edit, and NotVisibleError for an unknown key', async () => {
    const { live } = makeLive({ priorityEditRejected: true });
    const key = await live.createBug({
      projectKey: 'ENG', issueTypeId: '10001', summary: 'Bug', description: 'text', priority: { id: '2', name: 'High' },
    });
    await expect(live.setPriority(key, '4')).rejects.toBeInstanceOf(ApiError);
    await expect(live.setPriority('ENG-9999', '4')).rejects.toBeInstanceOf(NotVisibleError);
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
    await live.setSeedMarkers(key, { seedId: 'seed-1', itemId: 'U1', organizationId: '7' });
    const issue = issues.get(key);
    expect(issue?.labels).toEqual(['churnshield-demo', 'churnshield-demo-U1']);
    expect(issue?.property).toEqual({ seedId: 'seed-1', itemId: 'U1' });
    expect(issue?.orgIds).toEqual(['7']);
  });

  it('setSeedMarkers writes the property, then the labels, then the Organizations field (AC-75)', async () => {
    const { live, calls } = makeLive();
    const key = await seedRequest(live);
    calls.length = 0;
    await live.setSeedMarkers(key, { seedId: 'seed-1', itemId: 'U1', organizationId: '7' });
    const writes = calls.filter((c) => c.method === 'PUT').map((c) => c.path);
    expect(writes).toEqual([
      `/rest/api/3/issue/${key}/properties/churnshield-seed`,
      `/rest/api/3/issue/${key}`,
      `/rest/api/3/issue/${key}`,
    ]);
    const bodies = calls.filter((c) => c.method === 'PUT').map((c) => c.body as Record<string, unknown>);
    expect(Object.keys(bodies[0])).toEqual(['seedId', 'itemId']);
    expect(Object.keys(bodies[1])).toEqual(['update']);
    expect(Object.keys(bodies[2])).toEqual(['fields']);
  });

  it('a 400 on labels throws MarkersRejectedError after the property is set, and the Organizations field is not written (AC-75)', async () => {
    const { live, calls, issues } = makeLive({ labelsStatus: 400 });
    const key = await seedRequest(live);
    calls.length = 0;
    const error = await live.setSeedMarkers(key, { seedId: 'seed-1', itemId: 'U1', organizationId: '7' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MarkersRejectedError);
    expect(issues.get(key)?.property).toEqual({ seedId: 'seed-1', itemId: 'U1' });
    expect(issues.get(key)?.labels).toEqual([]);
    expect(issues.get(key)?.orgIds).toEqual([]);
    expect(calls.some((c) => c.path === '/rest/api/3/field')).toBe(false);
  });

  it('a 400 on the Organizations field throws MarkersRejectedError after property and labels are set (AC-75)', async () => {
    const { live, issues } = makeLive({ organizationsStatus: 400 });
    const key = await seedRequest(live);
    const error = await live.setSeedMarkers(key, { seedId: 'seed-1', itemId: 'U1', organizationId: '7' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MarkersRejectedError);
    expect(issues.get(key)?.property).toEqual({ seedId: 'seed-1', itemId: 'U1' });
    expect(issues.get(key)?.labels).toEqual(['churnshield-demo', 'churnshield-demo-U1']);
    expect(issues.get(key)?.orgIds).toEqual([]);
  });

  it('a 400 on the Organizations field is not asked for when the item has no organization', async () => {
    const { live } = makeLive({ organizationsStatus: 400 });
    const key = await seedRequest(live);
    await expect(live.setSeedMarkers(key, { seedId: 'seed-1', itemId: 'U4' })).resolves.toBeUndefined();
  });

  it.each([
    ['labels', { labelsStatus: 500 }, TransientApiError],
    ['labels', { labelsStatus: 403 }, NotVisibleError],
    ['labels', { labelsStatus: 422 }, ApiError],
    ['the Organizations field', { organizationsStatus: 500 }, TransientApiError],
    ['the Organizations field', { organizationsStatus: 404 }, NotVisibleError],
    ['the Organizations field', { organizationsStatus: 409 }, ApiError],
  ] as const)('a non-400 failure on %s keeps its mapping and is not a rejection', async (_name, options, expected) => {
    const { live } = makeLive(options);
    const key = await seedRequest(live);
    const error = await live.setSeedMarkers(key, { seedId: 'seed-1', itemId: 'U1', organizationId: '7' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(expected);
    expect(error).not.toBeInstanceOf(MarkersRejectedError);
  });

  it('a 400 on the property itself is an ApiError, not a marker rejection, and no label is written', async () => {
    const { live, issues } = makeLive();
    const key = await seedRequest(live);
    const original = hoisted.requestJira.getMockImplementation();
    hoisted.requestJira.mockImplementation(async (path: Route, init?: Init) =>
      path.value.includes('/properties/') && init?.method === 'PUT' ? json({}, 400) : (original as (p: Route, i?: Init) => Promise<Response>)(path, init),
    );
    const error = await live.setSeedMarkers(key, { seedId: 'seed-1', itemId: 'U1' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).not.toBeInstanceOf(MarkersRejectedError);
    expect(issues.get(key)?.labels).toEqual([]);
  });

  it.each(['property', 'labels', 'organizations'] as const)(
    'the consent error from the %s write passes through unchanged',
    async (which) => {
      const { live } = makeLive();
      const key = await seedRequest(live);
      const consent = Object.assign(new Error('consent'), { name: 'NEEDS_AUTHENTICATION_ERR' });
      const original = hoisted.requestJira.getMockImplementation() as (p: Route, i?: Init) => Promise<Response>;
      hoisted.requestJira.mockImplementation(async (path: Route, init?: Init) => {
        const isProperty = path.value.includes('/properties/');
        const body = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
        const hit =
          init?.method === 'PUT' &&
          ((which === 'property' && isProperty) ||
            (which === 'labels' && 'update' in body) ||
            (which === 'organizations' && 'fields' in body));
        if (hit) throw consent;
        return original(path, init);
      });
      const error = await live.setSeedMarkers(key, { seedId: 'seed-1', itemId: 'U1', organizationId: '7' }).catch((e: unknown) => e);
      expect(error).toBe(consent);
    },
  );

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

describe('read-back and deletion', () => {
  it('readSeedEvidence reads the issue fields and the seed property', async () => {
    const { live, calls } = makeLive();
    const key = await seedRequest(live);
    await live.setSeedMarkers(key, { seedId: 'seed-1', itemId: 'U1' });
    calls.length = 0;
    expect(await live.readSeedEvidence(key)).toEqual({
      property: { seedId: 'seed-1', itemId: 'U1' },
      reporterAccountId: 'fixture-account-1',
      created: '2026-12-15T10:00:00.000Z',
      projectKey: 'SUP',
    });
    expect(calls.map((c) => c.path)).toEqual([
      '/rest/api/3/issue/' + key + '?fields=reporter%2Ccreated%2Cproject',
      '/rest/api/3/issue/' + key + '/properties/churnshield-seed',
    ]);
  });

  it('readSeedEvidence ignores a property that lacks the seed and item ids', async () => {
    const { live, issues } = makeLive();
    const key = await seedRequest(live);
    const issue = issues.get(key);
    if (issue) issue.property = { seedId: 5 };
    expect((await live.readSeedEvidence(key)).property).toBeUndefined();
  });

  it('findBySeedLabel searches the label and follows every result page', async () => {
    const { live, calls } = makeLive({ searchPageSize: 1 });
    const a = await seedRequest(live, 'A');
    const b = await seedRequest(live, 'B');
    await seedRequest(live, 'Unmarked');
    await live.setSeedMarkers(a, { seedId: 's', itemId: 'U1' });
    await live.setSeedMarkers(b, { seedId: 's', itemId: 'U2' });
    calls.length = 0;
    expect(await live.findBySeedLabel()).toEqual([a, b]);
    const searches = calls.filter((c) => c.path === '/rest/api/3/search/jql');
    expect(searches).toHaveLength(2);
    expect((searches[0].body as { jql: string }).jql).toBe('labels = "churnshield-demo"');
  });

  it('findBySummary builds the recovery query and keeps only exact summaries created since the cutoff', async () => {
    const { live, calls } = makeLive();
    const key = await seedRequest(live, 'Exact summary');
    await seedRequest(live, 'Exact summary and more');
    calls.length = 0;
    const since = Date.UTC(2026, 11, 15, 9, 59);
    expect(await live.findBySummary('SUP', 'Exact summary', since)).toEqual([key]);
    expect((calls[0].body as { jql: string }).jql).toBe(
      'project = "SUP" AND reporter = currentUser() AND summary ~ "\\"Exact summary\\"" AND created >= "2026-12-14"',
    );
    expect(await live.findBySummary('SUP', 'Exact summary', Date.UTC(2026, 11, 15, 10, 1))).toEqual([]);
  });

  it('AC-83: findBySummary with reporter any drops the reporter clause and keeps the other checks', async () => {
    const { live, calls } = makeLive();
    const key = await seedRequest(live, 'Exact summary');
    await seedRequest(live, 'Exact summary and more');
    calls.length = 0;
    const since = Date.UTC(2026, 11, 15, 9, 59);
    expect(await live.findBySummary('SUP', 'Exact summary', since, 'any')).toEqual([key]);
    expect((calls[0].body as { jql: string }).jql).toBe(
      'project = "SUP" AND summary ~ "\\"Exact summary\\"" AND created >= "2026-12-14"',
    );
    expect(await live.findBySummary('SUP', 'Exact summary', Date.UTC(2026, 11, 15, 10, 1), 'any')).toEqual([]);
  });

  it('findBySummary quotes a summary containing a double quote or a backslash', async () => {
    const { live, calls } = makeLive();
    await live.findBySummary('SUP', 'Say "hi" \\ now', 0);
    const jql = (calls[0].body as { jql: string }).jql;
    // The phrase "Say \"hi\" \\ now" is itself escaped once more as a JQL string.
    expect(jql).toContain(String.raw`summary ~ "\"Say \\\"hi\\\" \\\\ now\""`);
  });

  it('jqlString escapes quotes and backslashes so the literal stays closed', () => {
    for (const value of ['plain', 'a"b', 'a\\b', '"', '\\"', 'line\nbreak', '\\\\"x"\\']) {
      const literal = jqlString(value);
      expect(literal.startsWith('"') && literal.endsWith('"')).toBe(true);
      const inner = literal.slice(1, -1);
      // Every quote inside is preceded by an odd run of backslashes, so none ends the literal early.
      expect(/(?<!\\)(?:\\\\)*"/.test(inner)).toBe(false);
      const decoded = inner.replace(/\\(.)/g, '$1');
      expect(decoded).toBe(value.replace(/[\u0000-\u001f]/g, ' '));
    }
  });

  it('countOrganizationUsers counts every page and is 0 for an organization without users', async () => {
    const { live } = makeLive({ organizationUsers: { '4': 5 }, userPageSize: 2 });
    const org = await live.createOrganization('Acme Analytics [demo]', SERVICE_DESK_ID);
    expect(await live.countOrganizationUsers(org.id)).toBe(5);
    const empty = await live.createOrganization('Globex Retail [demo]', SERVICE_DESK_ID);
    expect(await live.countOrganizationUsers(empty.id)).toBe(0);
  });

  it('deleteOrganization sends DELETE with the JSON headers', async () => {
    const { live, calls, orgs } = makeLive();
    const org = await live.createOrganization('Acme Analytics [demo]', SERVICE_DESK_ID);
    await live.deleteOrganization(org.id);
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', path: '/rest/servicedeskapi/organization/' + org.id });
    const init = hoisted.requestJira.mock.calls.at(-1)?.[1] as Init;
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', Accept: 'application/json' });
    expect(orgs.has(org.id)).toBe(false);
  });

  it('deleteIssue sends DELETE without the deleteSubtasks parameter', async () => {
    const { live, calls, issues } = makeLive();
    const key = await seedRequest(live);
    await live.deleteIssue(key);
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', path: '/rest/api/3/issue/' + key });
    expect(issues.has(key)).toBe(false);
  });
});
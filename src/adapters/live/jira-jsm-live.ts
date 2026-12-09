import { route } from '@forge/api';
import { SLA_CONCURRENCY } from '../../config';
import { mapWithConcurrency } from '../../shared/concurrency';
import { NotVisibleError, TransientApiError } from '../../ports/errors';
import type {
  BugView,
  CandidateView,
  DraftFields,
  JiraJsmPort,
  RequestSearch,
  RequestView,
  ServiceDesk,
} from '../../ports/jira-jsm';
import type { Organization, SlaSnapshot, StatusCategory } from '../../ports/types';
import { ORG_FIELD_CACHE_KEY, type KeyValueStore } from '../../storage/kv';
import { request } from './request';

const ORGANIZATIONS_SCHEMA = 'com.atlassian.servicedesk:sd-customer-organizations';
const ORG_FIELD_TTL_MS = 24 * 60 * 60 * 1000;
const SERVICE_DESK_LIMIT = 25;
const SERVICE_DESK_PAGE_SIZE = 50;
const SERVICE_DESK_MAX_PAGES = 10;
const NOT_IMPLEMENTED = 'not implemented';

interface OrgFieldCache {
  fieldId: string;
  savedAtMs: number;
}

interface JsonObject {
  [key: string]: unknown;
}

const asObject = (value: unknown): JsonObject =>
  typeof value === 'object' && value !== null ? (value as JsonObject) : {};
const asString = (value: unknown): string | null => (typeof value === 'string' ? value : null);

async function readJson(response: { json(): Promise<unknown> }): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new TransientApiError('unreadable response');
  }
}

function toStatusCategory(value: unknown): StatusCategory {
  return value === 'new' || value === 'done' ? value : 'indeterminate';
}

function toOrganizations(value: unknown): Organization[] {
  if (!Array.isArray(value)) return [];
  const orgs: Organization[] = [];
  for (const entry of value) {
    const o = asObject(entry);
    const id = typeof o.id === 'string' || typeof o.id === 'number' ? String(o.id) : null;
    const name = asString(o.name);
    if (id !== null && name !== null) orgs.push({ id, name });
  }
  return orgs;
}

/**
 * Reduces the JSM SLA response to one snapshot, looking at ongoing cycles only:
 * any breached cycle wins, else the earliest breach among running cycles,
 * else paused when every ongoing cycle is paused, else none.
 */
export function parseSla(body: unknown, fetchedAtMs: number): SlaSnapshot {
  const values = asObject(body).values;
  const cycles = (Array.isArray(values) ? values : [])
    .map((metric) => asObject(asObject(metric).ongoingCycle))
    .filter((cycle) => Object.keys(cycle).length > 0);
  if (cycles.length === 0) return { kind: 'none' };
  if (cycles.some((cycle) => cycle.breached === true)) return { kind: 'breached' };
  const notPaused = cycles.filter((cycle) => cycle.paused !== true);
  if (notPaused.length === 0) return { kind: 'paused' };
  const breachTimes: number[] = [];
  for (const cycle of notPaused) {
    const breachAt = asObject(cycle.breachTime).epochMillis;
    const remaining = asObject(cycle.remainingTime).millis;
    if (typeof breachAt === 'number') breachTimes.push(breachAt);
    else if (typeof remaining === 'number') breachTimes.push(fetchedAtMs + remaining);
  }
  return breachTimes.length > 0 ? { kind: 'running', breachAtMs: Math.min(...breachTimes) } : { kind: 'none' };
}

/** Live Jira and JSM adapter. Every call runs as the current user. */
export class LiveJiraJsm implements JiraJsmPort {
  constructor(private readonly deps: { store: KeyValueStore; clock: () => number }) {}

  async getJsmStatus(): Promise<'available' | 'missing'> {
    const response = await request(route`/rest/servicedeskapi/info`, { passStatuses: [404] });
    return response.status === 404 ? 'missing' : 'available';
  }

  async getBug(key: string): Promise<BugView> {
    const response = await request(
      route`/rest/api/3/issue/${key}?fields=${'summary,priority,project,issuelinks'}`,
    );
    const body = asObject(await readJson(response));
    const fields = asObject(body.fields);
    const links = Array.isArray(fields.issuelinks) ? fields.issuelinks : [];
    const linkedIssueKeys: string[] = [];
    for (const link of links) {
      const l = asObject(link);
      for (const side of [l.inwardIssue, l.outwardIssue]) {
        const linkedKey = asString(asObject(side).key);
        if (linkedKey !== null && !linkedIssueKeys.includes(linkedKey)) linkedIssueKeys.push(linkedKey);
      }
    }
    return {
      key: asString(body.key) ?? key,
      summary: asString(fields.summary) ?? '',
      priorityName: asString(asObject(fields.priority).name),
      projectType: asString(asObject(fields.project).projectTypeKey) ?? '',
      linkedIssueKeys,
    };
  }

  async getRequests(keys: readonly string[]): Promise<RequestView[]> {
    const unique = [...new Set(keys)];
    if (unique.length === 0) return [];
    const orgFieldId = await this.getOrganizationsFieldId();
    const fieldList = ['status', 'project', 'reporter', ...(orgFieldId ? [orgFieldId] : [])].join(',');
    // Bulk fetch does not report unknown keys (spike S10), so each key is read on its own.
    const views = await mapWithConcurrency(unique, SLA_CONCURRENCY, async (key) => {
      try {
        const response = await request(route`/rest/api/3/issue/${key}?fields=${fieldList}`);
        const body = asObject(await readJson(response));
        const fields = asObject(body.fields);
        const project = asObject(fields.project);
        const status = asObject(fields.status);
        const view: RequestView = {
          key: asString(body.key) ?? key,
          projectKey: asString(project.key) ?? '',
          isServiceRequest: project.projectTypeKey === 'service_desk',
          statusCategory: toStatusCategory(asObject(status.statusCategory).key),
          organizations: orgFieldId ? toOrganizations(fields[orgFieldId]) : [],
          reporterDisplayName: asString(asObject(fields.reporter).displayName),
        };
        return view;
      } catch (error) {
        if (error instanceof NotVisibleError) return null;
        throw error;
      }
    });
    return views.filter((view): view is RequestView => view !== null);
  }

  async getSla(requestKey: string): Promise<SlaSnapshot> {
    const response = await request(route`/rest/servicedeskapi/request/${requestKey}/sla`);
    return parseSla(await readJson(response), this.deps.clock());
  }

  async listServiceDesks(): Promise<ServiceDesk[]> {
    const desks: ServiceDesk[] = [];
    let start = 0;
    for (let page = 0; page < SERVICE_DESK_MAX_PAGES; page += 1) {
      const response = await request(
        route`/rest/servicedeskapi/servicedesk?start=${start}&limit=${SERVICE_DESK_PAGE_SIZE}`,
      );
      const body = asObject(await readJson(response));
      const values = Array.isArray(body.values) ? body.values : [];
      for (const value of values) {
        const v = asObject(value);
        const id = typeof v.id === 'string' || typeof v.id === 'number' ? String(v.id) : null;
        const projectKey = asString(v.projectKey);
        const projectName = asString(v.projectName);
        if (id !== null && projectKey !== null && projectName !== null) desks.push({ id, projectKey, projectName });
      }
      if (body.isLastPage !== false || values.length === 0) break;
      start += values.length;
    }
    return desks.sort((a, b) => a.projectName.localeCompare(b.projectName)).slice(0, SERVICE_DESK_LIMIT);
  }

  searchRequests(q: RequestSearch): Promise<CandidateView[]> {
    void q;
    return Promise.reject(new Error(NOT_IMPLEMENTED));
  }

  getDraftFields(bugKey: string): Promise<DraftFields> {
    void bugKey;
    return Promise.reject(new Error(NOT_IMPLEMENTED));
  }

  async createRelatesLink(bugKey: string, requestKey: string): Promise<void> {
    await request(route`/rest/api/3/issueLink`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        type: { name: 'Relates' },
        inwardIssue: { key: bugKey },
        outwardIssue: { key: requestKey },
      }),
    });
  }

  /** The Organizations custom field id differs per site: found once, kept for 24 hours. */
  protected async getOrganizationsFieldId(): Promise<string | null> {
    const cached = await this.deps.store.get<OrgFieldCache>(ORG_FIELD_CACHE_KEY);
    const now = this.deps.clock();
    if (cached && now - cached.savedAtMs <= ORG_FIELD_TTL_MS) return cached.fieldId;
    const response = await request(route`/rest/api/3/field`);
    const body = await readJson(response);
    const fields = Array.isArray(body) ? body : [];
    const found = fields.find((f) => asObject(asObject(f).schema).custom === ORGANIZATIONS_SCHEMA);
    const fieldId = asString(asObject(found).id);
    if (fieldId === null) return null;
    await this.deps.store.set<OrgFieldCache>(ORG_FIELD_CACHE_KEY, { fieldId, savedAtMs: now });
    return fieldId;
  }
}

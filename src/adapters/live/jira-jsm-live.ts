import { route } from '@forge/api';
import { REQUEST_READ_CONCURRENCY } from '../../config';
import { adfToPlainText } from '../../domain/text';
import { ApiError, NotVisibleError, TransientApiError, rethrowIfNeedsAuthentication } from '../../ports/errors';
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
import { mapWithConcurrency } from '../../shared/concurrency';
import { ORG_FIELD_CACHE_KEY, type KeyValueStore } from '../../storage/kv';
import { request } from './request';

const ORGANIZATIONS_SCHEMA = 'com.atlassian.servicedesk:sd-customer-organizations';
const ORG_FIELD_TTL_MS = 24 * 60 * 60 * 1000;
const SERVICE_DESK_LIMIT = 25;
const SERVICE_DESK_PAGE_SIZE = 50;
const SERVICE_DESK_MAX_PAGES = 10;
const SEARCH_MAX_RESULTS = 100;
const BULK_FETCH_MAX_KEYS = 100;
const DRAFT_FIELDS = 'summary,status,resolution,fixVersions,updated';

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
const asId = (value: unknown): string | null =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : null;
const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

async function readJson(response: { json(): Promise<unknown> }): Promise<unknown> {
  try {
    return await response.json();
  } catch (error) {
    rethrowIfNeedsAuthentication(error);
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

/** A JQL string literal: control characters become spaces, backslashes and double quotes are escaped. */
function jqlLiteral(value: string): string {
  return `"${value.replace(/[\u0000-\u001f]/g, ' ').replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** Jira timestamps end in +hhmm; normalise to ISO or null when unreadable. */
function toIsoTime(value: string | null): string | null {
  if (value === null) return null;
  const ms = Date.parse(value.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/** The candidate search JQL (ARCHITECTURE.md, Rovo agent design). Every value is quoted and escaped. */
export function buildSearchJql(q: RequestSearch): string {
  const days = Math.max(1, Math.trunc(q.createdWithinDays));
  const clauses = [
    `project in (${q.projectKeys.map(jqlLiteral).join(', ')})`,
    'statusCategory != Done',
    `created >= -${days}d`,
    `issue not in linkedIssues(${jqlLiteral(q.notLinkedTo)})`,
  ];
  if (q.terms.length > 0) clauses.push(`(${q.terms.map((t) => `text ~ ${jqlLiteral(t)}`).join(' OR ')})`);
  return `${clauses.join(' AND ')} ORDER BY created DESC`;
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
    const response = await request(route`/rest/servicedeskapi/info`, { passStatuses: [403, 404] });
    return response.status === 403 || response.status === 404 ? 'missing' : 'available';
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
      priorityId: asId(asObject(fields.priority).id),
      projectType: asString(asObject(fields.project).projectTypeKey) ?? '',
      linkedIssueKeys,
    };
  }

  async getRequests(keys: readonly string[]): Promise<RequestView[]> {
    const unique = [...new Set(keys)];
    if (unique.length === 0) return [];
    const orgFieldId = await this.getOrganizationsFieldId();
    const fieldList = ['status', 'project', 'reporter', ...(orgFieldId ? [orgFieldId] : [])];
    // One bulk call per 100 keys, one after another. Keys the user cannot view, keys that no longer
    // exist and keys listed in issueErrors are absent from `issues`, so they are left out. A moved
    // key comes back under its new key. When the bulk call fails as a whole with 400, 403 or 404, the
    // chunk is read key by key instead, so one unreadable key cannot fail the panel (AC-11).
    const views: RequestView[] = [];
    const toView = (entry: JsonObject, fallbackKey: string | null): RequestView | undefined => {
      const key = asString(entry.key) ?? fallbackKey;
      if (key === null) return undefined;
      const fields = asObject(entry.fields);
      const project = asObject(fields.project);
      const status = asObject(fields.status);
      return {
        key,
        projectKey: asString(project.key) ?? '',
        isServiceRequest: project.projectTypeKey === 'service_desk',
        statusCategory: toStatusCategory(asObject(status.statusCategory).key),
        organizations: orgFieldId ? toOrganizations(fields[orgFieldId]) : [],
        reporterDisplayName: asString(asObject(fields.reporter).displayName),
      };
    };
    const readOne = async (key: string): Promise<RequestView | undefined> => {
      try {
        const response = await request(route`/rest/api/3/issue/${key}?fields=${fieldList.join(',')}`);
        return toView(asObject(await readJson(response)), key);
      } catch (error) {
        rethrowIfNeedsAuthentication(error);
        if (error instanceof NotVisibleError) return undefined;
        throw error;
      }
    };
    for (let from = 0; from < unique.length; from += BULK_FETCH_MAX_KEYS) {
      const chunk = unique.slice(from, from + BULK_FETCH_MAX_KEYS);
      let response;
      try {
        response = await request(route`/rest/api/3/issue/bulkfetch`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ issueIdsOrKeys: chunk, fields: fieldList }),
        });
      } catch (error) {
        rethrowIfNeedsAuthentication(error);
        if (!(error instanceof NotVisibleError) && !(error instanceof ApiError && error.status === 400)) throw error;
        const single = await mapWithConcurrency(chunk, REQUEST_READ_CONCURRENCY, readOne);
        for (const view of single) if (view) views.push(view);
        continue;
      }
      const body = asObject(await readJson(response));
      for (const entry of asArray(body.issues).map(asObject)) {
        const view = toView(entry, null);
        if (view) views.push(view);
      }
    }
    return views;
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

  async searchRequests(q: RequestSearch): Promise<CandidateView[]> {
    const limit = Math.min(Math.max(Math.trunc(q.limit), 0), SEARCH_MAX_RESULTS);
    if (q.projectKeys.length === 0 || limit === 0) return [];
    const orgFieldId = await this.getOrganizationsFieldId();
    const fields = ['summary', 'description', 'created', 'status', 'reporter', ...(orgFieldId ? [orgFieldId] : [])];
    const response = await request(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ jql: buildSearchJql(q), fields, maxResults: limit }),
    });
    const body = asObject(await readJson(response));
    const candidates: CandidateView[] = [];
    for (const entry of asArray(body.issues).map(asObject)) {
      const key = asString(entry.key);
      const f = asObject(entry.fields);
      const status = asObject(f.status);
      if (key === null || key === q.notLinkedTo) continue;
      if (toStatusCategory(asObject(status.statusCategory).key) === 'done') continue;
      candidates.push({
        key,
        summary: asString(f.summary) ?? '',
        descriptionText: adfToPlainText(f.description),
        created: toIsoTime(asString(f.created)) ?? '',
        statusName: asString(status.name) ?? '',
        reporterDisplayName: asString(asObject(f.reporter).displayName),
        organizationNames: orgFieldId ? toOrganizations(f[orgFieldId]).map((o) => o.name) : [],
      });
    }
    return candidates.slice(0, limit);
  }

  async getDraftFields(bugKey: string): Promise<DraftFields> {
    const response = await request(route`/rest/api/3/issue/${bugKey}?fields=${DRAFT_FIELDS}`);
    const fields = asObject(asObject(await readJson(response)).fields);
    const status = asObject(fields.status);
    return {
      summary: asString(fields.summary) ?? '',
      statusName: asString(status.name) ?? '',
      statusCategory: toStatusCategory(asObject(status.statusCategory).key),
      resolutionName: asString(asObject(fields.resolution).name),
      fixVersions: asArray(fields.fixVersions).map((version) => {
        const v = asObject(version);
        return { name: asString(v.name) ?? '', releaseDate: asString(v.releaseDate) };
      }),
      updated: toIsoTime(asString(fields.updated)) ?? '',
    };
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

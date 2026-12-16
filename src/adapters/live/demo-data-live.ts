import { route } from '@forge/api';
import {
  ApiError,
  MarkersRejectedError,
  NotVisibleError,
  TransientApiError,
  rethrowIfNeedsAuthentication,
} from '../../ports/errors';
import type {
  CreatableProject,
  CreateBugInput,
  CreateRequestInput,
  DemoDataPort,
  IssueTypeRef,
  OrganizationRef,
  PriorityRef,
  SeedEvidence,
  SeedMarkers,
} from '../../ports/demo-data';
import { LiveJiraJsm } from './jira-jsm-live';
import { request } from './request';

const SEED_LABEL = 'churnshield-demo';
const SEED_PROPERTY = 'churnshield-seed';
const JSON_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json' };
const PROJECT_PAGE_SIZE = 50;
const ORGANIZATION_PAGE_SIZE = 50;
const MAX_PAGES = 10;
const REQUEST_TYPE_LIMIT = 50;
const SEARCH_PAGE_SIZE = 100;

interface JsonObject {
  [key: string]: unknown;
}

const asObject = (value: unknown): JsonObject =>
  typeof value === 'object' && value !== null ? (value as JsonObject) : {};
const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const asString = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const asId = (value: unknown): string | null =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : null;

async function readJson(response: { json(): Promise<unknown> }): Promise<JsonObject | unknown[]> {
  try {
    const body: unknown = await response.json();
    return Array.isArray(body) ? body : asObject(body);
  } catch (error) {
    rethrowIfNeedsAuthentication(error);
    throw new TransientApiError('unreadable response');
  }
}

const readObject = async (response: { json(): Promise<unknown> }): Promise<JsonObject> =>
  asObject(await readJson(response));

function adf(text: string): JsonObject {
  return {
    type: 'doc',
    version: 1,
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  };
}

const post = (body: unknown) => ({
  method: 'POST',
  headers: JSON_HEADERS,
  body: JSON.stringify(body),
});
const put = (body: unknown) => ({
  method: 'PUT',
  headers: JSON_HEADERS,
  body: JSON.stringify(body),
});

/** Runs a marker write; a 400 means the screens reject it, which callers treat differently from other failures. */
async function rejectedAsMarkers(write: () => Promise<unknown>): Promise<void> {
  try {
    await write();
  } catch (error) {
    rethrowIfNeedsAuthentication(error);
    if (error instanceof ApiError && error.status === 400) throw new MarkersRejectedError();
    throw error;
  }
}

/** A JQL string literal: backslashes and double quotes escaped, control characters turned into spaces. */
export function jqlString(value: string): string {
  return `"${jqlEscape(value)}"`;
}

function jqlEscape(value: string): string {
  return value.replace(/[\u0000-\u001f]/g, ' ').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/** Jira timestamps end in +hhmm; normalise to ISO or null when unreadable. */
function toIsoTime(value: string | null): string | null {
  if (value === null) return null;
  const ms = Date.parse(value.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/** A day-precise lower bound (UTC date, one day earlier) that holds in every user time zone. */
const dayBefore = (ms: number): string => new Date(ms - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

interface FoundIssue {
  key: string;
  fields: JsonObject;
}

async function searchIssues(jql: string, fields: string[]): Promise<FoundIssue[]> {
  const found: FoundIssue[] = [];
  let nextPageToken: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const response = await request(
      route`/rest/api/3/search/jql`,
      post({ jql, fields, maxResults: SEARCH_PAGE_SIZE, ...(nextPageToken ? { nextPageToken } : {}) }),
    );
    const body = await readObject(response);
    for (const entry of asArray(body.issues).map(asObject)) {
      const key = asString(entry.key);
      if (key !== null) found.push({ key, fields: asObject(entry.fields) });
    }
    nextPageToken = asString(body.nextPageToken) ?? undefined;
    if (nextPageToken === undefined) break;
  }
  return found;
}
/**
 * Live seeder write surface. Extends the read adapter so one object satisfies
 * DemoDataPort & JiraJsmPort. Every call runs as the current user.
 */
export class LiveDemoData extends LiveJiraJsm implements DemoDataPort {
  async isSiteAdmin(): Promise<boolean> {
    const response = await request(route`/rest/api/3/mypermissions?permissions=${'ADMINISTER'}`);
    const permissions = asObject((await readObject(response)).permissions);
    return asObject(permissions.ADMINISTER).havePermission === true;
  }

  async canBrowseProject(projectKey: string): Promise<boolean> {
    try {
      const response = await request(
        route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=${'BROWSE_PROJECTS'}`,
      );
      const permissions = asObject((await readObject(response)).permissions);
      return asObject(permissions.BROWSE_PROJECTS).havePermission === true;
    } catch (error) {
      rethrowIfNeedsAuthentication(error);
      // The request layer reports 403 and 404 alike: the project is hidden or gone. Any other failure is not an answer.
      if (error instanceof NotVisibleError) return false;
      throw error;
    }
  }

  async listCreatableProjects(): Promise<CreatableProject[]> {
    const projects: CreatableProject[] = [];
    let start = 0;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const response = await request(
        route`/rest/api/3/project/search?action=${'create'}&startAt=${start}&maxResults=${PROJECT_PAGE_SIZE}`,
      );
      const body = await readObject(response);
      const values = asArray(body.values);
      for (const value of values) {
        const v = asObject(value);
        const key = asString(v.key);
        const name = asString(v.name);
        if (key !== null && name !== null && v.projectTypeKey !== 'service_desk') projects.push({ key, name });
      }
      if (body.isLast !== false || values.length === 0) break;
      start += values.length;
    }
    return projects.sort((a, b) => a.name.localeCompare(b.name));
  }

  async findRequestType(serviceDeskId: string): Promise<string | null> {
    let types: unknown[];
    try {
      const response = await request(
        route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype?limit=${REQUEST_TYPE_LIMIT}`,
      );
      types = asArray((await readObject(response)).values);
    } catch (error) {
      if (error instanceof NotVisibleError) return null;
      throw error;
    }
    for (const type of types) {
      const typeId = asId(asObject(type).id);
      if (typeId === null) continue;
      try {
        const response = await request(
          route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype/${typeId}/field`,
        );
        const fields = asArray((await readObject(response)).requestTypeFields).map(asObject);
        const required = fields.filter((f) => f.required === true).map((f) => asString(f.fieldId));
        if (required.length > 0 && required.every((id) => id === 'summary' || id === 'description')) return typeId;
      } catch (error) {
        if (!(error instanceof NotVisibleError)) throw error;
      }
    }
    return null;
  }

  async findBugIssueType(projectKey: string): Promise<IssueTypeRef | null> {
    try {
      const project = await readObject(await request(route`/rest/api/3/project/${projectKey}`));
      if (project.projectTypeKey === 'service_desk') return null;
      const response = await request(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`);
      const types: IssueTypeRef[] = [];
      for (const entry of asArray((await readObject(response)).issueTypes)) {
        const t = asObject(entry);
        const id = asId(t.id);
        const name = asString(t.name);
        if (id !== null && name !== null && t.subtask !== true) types.push({ id, name });
      }
      return types.find((t) => t.name === 'Bug') ?? types[0] ?? null;
    } catch (error) {
      if (error instanceof NotVisibleError) return null;
      throw error;
    }
  }

  async findPriority(names: readonly string[], fallbackIds: readonly string[]): Promise<PriorityRef | null> {
    const response = await request(route`/rest/api/3/priority`);
    const site: PriorityRef[] = [];
    for (const entry of (await readJson(response)) as unknown[]) {
      const priority = asObject(entry);
      const id = asId(priority.id);
      const name = asString(priority.name);
      if (id !== null && name !== null) site.push({ id, name });
    }
    for (const wanted of names) {
      const found = site.find((p) => p.name.toLowerCase() === wanted.toLowerCase());
      if (found !== undefined) return found;
    }
    for (const id of fallbackIds) {
      const found = site.find((p) => p.id === id);
      if (found !== undefined) return found;
    }
    return null;
  }

  async setPriority(key: string, priorityId: string): Promise<void> {
    await request(route`/rest/api/3/issue/${key}`, put({ fields: { priority: { id: priorityId } } }));
  }

  async createBug(input: CreateBugInput): Promise<string> {
    const fields = {
      project: { key: input.projectKey },
      issuetype: { id: input.issueTypeId },
      summary: input.summary,
      description: adf(input.description),
    };
    let response;
    if (input.priority === null) {
      response = await request(route`/rest/api/3/issue`, post({ fields }));
    } else {
      try {
        response = await request(
          route`/rest/api/3/issue`,
          post({ fields: { ...fields, priority: { id: input.priority.id } } }),
        );
      } catch (error) {
        // A project whose create screen has no Priority field rejects it; create the bug without one.
        if (!(error instanceof ApiError)) throw error;
        response = await request(route`/rest/api/3/issue`, post({ fields }));
      }
    }
    const key = asString((await readObject(response)).key);
    if (key === null) throw new TransientApiError('unreadable response');
    return key;
  }

  async createRequest(input: CreateRequestInput): Promise<string> {
    const response = await request(
      route`/rest/servicedeskapi/request`,
      post({
        serviceDeskId: input.serviceDeskId,
        requestTypeId: input.requestTypeId,
        requestFieldValues: { summary: input.summary, description: input.description },
      }),
    );
    const key = asString((await readObject(response)).issueKey);
    if (key === null) throw new TransientApiError('unreadable response');
    return key;
  }

  /**
   * The property goes first because screens do not affect properties: whatever is rejected afterwards, removal can
   * still prove the issue is ours. A 400 on labels or the Organizations field means the screens reject them.
   */
  async setSeedMarkers(key: string, markers: SeedMarkers): Promise<void> {
    await request(
      route`/rest/api/3/issue/${key}/properties/${SEED_PROPERTY}`,
      put({ seedId: markers.seedId, itemId: markers.itemId }),
    );
    await rejectedAsMarkers(() =>
      request(
        route`/rest/api/3/issue/${key}`,
        put({ update: { labels: [{ add: SEED_LABEL }, { add: `${SEED_LABEL}-${markers.itemId}` }] } }),
      ),
    );
    if (markers.organizationId === undefined) return;
    const orgFieldId = await this.getOrganizationsFieldId();
    if (orgFieldId === null) throw new ApiError(422, 'organizations field not found');
    await rejectedAsMarkers(() =>
      request(route`/rest/api/3/issue/${key}`, put({ fields: { [orgFieldId]: [Number(markers.organizationId)] } })),
    );
  }

  async findOrganizationByName(name: string): Promise<OrganizationRef | undefined> {
    let start = 0;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const response = await request(
        route`/rest/servicedeskapi/organization?start=${start}&limit=${ORGANIZATION_PAGE_SIZE}`,
        { headers: JSON_HEADERS },
      );
      const body = await readObject(response);
      const values = asArray(body.values).map(asObject);
      for (const v of values) {
        const id = asId(v.id);
        if (id !== null && v.name === name) return { id, name };
      }
      if (body.isLastPage !== false || values.length === 0) break;
      start += values.length;
    }
    return undefined;
  }

  async listOrganizations(): Promise<OrganizationRef[]> {
    const found: OrganizationRef[] = [];
    let start = 0;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const response = await request(
        route`/rest/servicedeskapi/organization?start=${start}&limit=${ORGANIZATION_PAGE_SIZE}`,
        { headers: JSON_HEADERS },
      );
      const body = await readObject(response);
      const values = asArray(body.values).map(asObject);
      for (const v of values) {
        const id = asId(v.id);
        if (id !== null && typeof v.name === 'string') found.push({ id, name: v.name });
      }
      if (body.isLastPage !== false || values.length === 0) break;
      start += values.length;
    }
    return found;
  }

  async createOrganization(name: string, serviceDeskId: string): Promise<OrganizationRef> {
    const response = await request(route`/rest/servicedeskapi/organization`, post({ name }));
    const id = asId((await readObject(response)).id);
    if (id === null) throw new TransientApiError('unreadable response');
    await request(
      route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/organization`,
      post({ organizationId: Number(id) }),
    );
    return { id, name };
  }

  async addPublicComment(requestKey: string, body: string): Promise<void> {
    await request(route`/rest/servicedeskapi/request/${requestKey}/comment`, post({ body, public: true }));
  }

  async moveToWaitingForCustomer(requestKey: string): Promise<boolean> {
    const response = await request(route`/rest/servicedeskapi/request/${requestKey}/transition`, {
      headers: JSON_HEADERS,
    });
    const waiting = asArray((await readObject(response)).values)
      .map(asObject)
      .find((t) => /waiting for customer/i.test(asString(t.name) ?? ''));
    const id = waiting === undefined ? null : asId(waiting.id);
    if (id === null) return false;
    await request(route`/rest/servicedeskapi/request/${requestKey}/transition`, post({ id }));
    return true;
  }

  async readSeedEvidence(key: string): Promise<SeedEvidence> {
    const issue = await readObject(
      await request(route`/rest/api/3/issue/${key}?fields=${'reporter,created,project'}`),
    );
    const fields = asObject(issue.fields);
    const projectKey = asString(asObject(fields.project).key);
    const created = toIsoTime(asString(fields.created));
    if (projectKey === null || created === null) throw new TransientApiError('unreadable response');
    const response = await request(route`/rest/api/3/issue/${key}/properties/${SEED_PROPERTY}`, {
      headers: JSON_HEADERS,
      passStatuses: [404],
    });
    let property: SeedEvidence['property'];
    if (response.ok) {
      const value = asObject((await readObject(response)).value);
      const seedId = asString(value.seedId);
      const itemId = asString(value.itemId);
      if (seedId !== null && itemId !== null) property = { seedId, itemId };
    }
    return {
      property,
      reporterAccountId: asString(asObject(fields.reporter).accountId),
      created,
      projectKey,
    };
  }

  async findBySeedLabel(): Promise<string[]> {
    const issues = await searchIssues(`labels = ${jqlString(SEED_LABEL)}`, ['summary']);
    return issues.map((i) => i.key);
  }

  async findBySummary(
    projectKey: string,
    summary: string,
    createdSinceMs: number,
    reporter: 'current-user' | 'any' = 'current-user',
  ): Promise<string[]> {
    // The text search is fuzzy and the date bound is day-precise, so the exact checks are made on the results.
    const jql =
      `project = ${jqlString(projectKey)}${reporter === 'current-user' ? ' AND reporter = currentUser()' : ''}` +
      ` AND summary ~ ${jqlString(`"${jqlEscape(summary)}"`)} AND created >= ${jqlString(dayBefore(createdSinceMs))}`;
    const issues = await searchIssues(jql, ['summary', 'created']);
    return issues
      .filter((i) => i.fields.summary === summary && Date.parse(toIsoTime(asString(i.fields.created)) ?? '') >= createdSinceMs)
      .map((i) => i.key);
  }

  async countOrganizationUsers(organizationId: string): Promise<number> {
    let start = 0;
    let count = 0;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const response = await request(
        route`/rest/servicedeskapi/organization/${organizationId}/user?start=${start}&limit=${ORGANIZATION_PAGE_SIZE}`,
        { headers: JSON_HEADERS },
      );
      const body = await readObject(response);
      const values = asArray(body.values);
      count += values.length;
      if (body.isLastPage !== false || values.length === 0) break;
      start += values.length;
    }
    return count;
  }

  async deleteOrganization(organizationId: string): Promise<void> {
    // The endpoint answers 415 without the JSON headers.
    await request(route`/rest/servicedeskapi/organization/${organizationId}`, {
      method: 'DELETE',
      headers: JSON_HEADERS,
    });
  }

  async deleteIssue(key: string): Promise<void> {
    await request(route`/rest/api/3/issue/${key}`, { method: 'DELETE' });
  }
}
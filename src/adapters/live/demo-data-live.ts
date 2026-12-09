import { route } from '@forge/api';
import { ApiError, NotVisibleError, TransientApiError } from '../../ports/errors';
import type {
  CreatableProject,
  CreateBugInput,
  CreateRequestInput,
  DemoDataPort,
  IssueTypeRef,
  OrganizationRef,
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
const NOT_IMPLEMENTED = 'not implemented';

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
  } catch {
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

  async findPriority(names: readonly string[]): Promise<string | null> {
    const response = await request(route`/rest/api/3/priority`);
    const siteNames = (await readJson(response) as unknown[])
      .map((p) => asString(asObject(p).name))
      .filter((n): n is string => n !== null);
    for (const wanted of names) {
      const found = siteNames.find((n) => n.toLowerCase() === wanted.toLowerCase());
      if (found !== undefined) return found;
    }
    return null;
  }

  async createBug(input: CreateBugInput): Promise<string> {
    const fields = {
      project: { key: input.projectKey },
      issuetype: { id: input.issueTypeId },
      summary: input.summary,
      description: adf(input.description),
    };
    let response;
    if (input.priorityName === null) {
      response = await request(route`/rest/api/3/issue`, post({ fields }));
    } else {
      try {
        response = await request(
          route`/rest/api/3/issue`,
          post({ fields: { ...fields, priority: { name: input.priorityName } } }),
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

  async setSeedMarkers(key: string, markers: SeedMarkers): Promise<void> {
    await request(
      route`/rest/api/3/issue/${key}`,
      put({ update: { labels: [{ add: SEED_LABEL }, { add: `${SEED_LABEL}-${markers.itemId}` }] } }),
    );
    await request(
      route`/rest/api/3/issue/${key}/properties/${SEED_PROPERTY}`,
      put({ seedId: markers.seedId, itemId: markers.itemId }),
    );
    if (markers.organizationId === undefined) return;
    const orgFieldId = await this.getOrganizationsFieldId();
    if (orgFieldId === null) throw new ApiError(422, 'organizations field not found');
    await request(
      route`/rest/api/3/issue/${key}`,
      put({ fields: { [orgFieldId]: [Number(markers.organizationId)] } }),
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

  // Implemented in the next part of the live DemoDataPort.
  readSeedEvidence(key: string): Promise<SeedEvidence> {
    void key;
    return Promise.reject(new Error(NOT_IMPLEMENTED));
  }

  findBySeedLabel(): Promise<string[]> {
    return Promise.reject(new Error(NOT_IMPLEMENTED));
  }

  findBySummary(projectKey: string, summary: string, createdSinceMs: number): Promise<string[]> {
    void projectKey;
    void summary;
    void createdSinceMs;
    return Promise.reject(new Error(NOT_IMPLEMENTED));
  }

  countOrganizationUsers(organizationId: string): Promise<number> {
    void organizationId;
    return Promise.reject(new Error(NOT_IMPLEMENTED));
  }

  deleteOrganization(organizationId: string): Promise<void> {
    void organizationId;
    return Promise.reject(new Error(NOT_IMPLEMENTED));
  }

  deleteIssue(key: string): Promise<void> {
    void key;
    return Promise.reject(new Error(NOT_IMPLEMENTED));
  }
}

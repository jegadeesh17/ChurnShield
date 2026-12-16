import {
  ApiError,
  MarkersRejectedError,
  NotVisibleError,
  type BugView,
  type CandidateView,
  type DraftFields,
  type JiraJsmPort,
  type RequestSearch,
  type RequestView,
  type ServiceDesk,
} from '../../ports/jira-jsm';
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
import type { Organization, SlaSnapshot, StatusCategory } from '../../ports/types';

export interface FakeProject {
  key: string;
  name: string;
  type: 'software' | 'service_desk';
  serviceDeskId?: string;
}

export interface FakeIssue {
  key: string;
  projectKey: string;
  summary: string;
  description?: string;
  created?: string; // ISO
  updated?: string; // ISO
  statusName?: string;
  statusCategory?: StatusCategory;
  priorityName?: string | null;
  /** Priority id as Jira returns it. When left out it is the id of the priority called `priorityName` in `priorities`, or null. */
  priorityId?: string | null;
  reporterDisplayName?: string | null;
  reporterAccountId?: string | null;
  organizations?: Organization[];
  sla?: SlaSnapshot;
  resolutionName?: string | null;
  fixVersions?: { name: string; releaseDate: string | null }[];
}

export interface FakeLink {
  from: string; // inward issue (the bug, for links the app creates)
  to: string; // outward issue
  type: string;
}

export interface FakeData {
  jsmAvailable?: boolean;
  projects: FakeProject[];
  issues: FakeIssue[];
  links?: FakeLink[];
  /** Keys the current user cannot view. Everything else is visible. */
  invisibleKeys?: string[];
  /** Keys the current user can view but whose SLA they cannot read. */
  slaInvisibleKeys?: string[];
  /** Project keys that make any request search naming them fail with a 400 (a portal-only desk). */
  searchRejectedProjectKeys?: string[];
  /** Keys that no longer exist as such because the request moved: old key to the key it has now. */
  movedKeys?: Record<string, string>;
}

export type FakeWrite = { method: string; [field: string]: unknown };

export type StoredIssue = Required<Omit<FakeIssue, 'description' | 'priorityId'>> & {
  description: string;
  priorityId?: string | null;
};

export const FAKE_NOW_MS = Date.UTC(2026, 11, 15, 10, 0, 0);

const WORD = /[a-z0-9]+/g;
const words = (text: string): string[] => text.toLowerCase().match(WORD) ?? [];

export const FAKE_ACCOUNT_ID = 'fixture-account-1';
export const DEMO_LABEL = 'churnshield-demo';
/** Jira's five system priorities with their real ids. */
const DEFAULT_PRIORITIES: PriorityRef[] = [
  { id: '1', name: 'Highest' },
  { id: '2', name: 'High' },
  { id: '3', name: 'Medium' },
  { id: '4', name: 'Low' },
  { id: '5', name: 'Lowest' },
];
export interface FakeOrganization extends OrganizationRef {
  userCount: number;
}
/** In-memory test double for JiraJsmPort and DemoDataPort. */
export class InMemoryJiraJsm implements JiraJsmPort, DemoDataPort {
  jsmAvailable: boolean;
  readonly projects = new Map<string, FakeProject>();
  readonly issues = new Map<string, StoredIssue>();
  readonly links: FakeLink[] = [];
  readonly invisibleKeys = new Set<string>();
  readonly slaInvisibleKeys = new Set<string>();
  /** Project keys the current user holds no BROWSE_PROJECTS permission on, as after losing access. */
  readonly invisibleProjectKeys = new Set<string>();
  readonly searchRejectedProjectKeys = new Set<string>();
  /** Old key to new key. Reading an old key returns the issue under its new key, as Jira's bulk read does. */
  readonly movedKeys = new Map<string, string>();
  readonly writeLog: FakeWrite[] = [];
  /** Every port call as method or method:detail, in order. */
  readonly callLog: string[] = [];
  now: () => number = () => FAKE_NOW_MS;
  /** Whether the current user holds ADMINISTER. */
  asAdmin = true;
  /** The current user's account ID, recorded as the reporter of created issues. */
  accountId = FAKE_ACCOUNT_ID;
  /** The priorities the site has, with the ids it gives them. Rename or drop entries to model a translated or trimmed site. */
  priorities: PriorityRef[] = DEFAULT_PRIORITIES.map((p) => ({ ...p }));
  /** Priority of a bug created without one, or whose priority the site ignores. */
  defaultPriorityName: string | null = null;
  /** When true, createBug ignores the priority it is given, as a project without a Priority field does. */
  ignorePriorityOnCreate = false;
  /** When true, setPriority is rejected with a 400. */
  rejectPriorityEdit = false;
  /** When true, setSeedMarkers sets the property, then rejects labels, as a project whose screens lack labels does. */
  rejectLabels = false;
  /** When true, setSeedMarkers sets the property and labels, then rejects the Organizations field. */
  rejectOrganizations = false;
  /** Each setSeedMarkers write as `<key>:<property|labels|organizations>`, in the order it was attempted. */
  readonly markerOrder: string[] = [];
  /** Service desk IDs that have no request type with only summary and description required. */
  readonly desksWithoutRequestType = new Set<string>();
  /** Request keys that have a Waiting for customer transition. */
  readonly waitingTransitionKeys = new Set<string>();
  readonly organizations = new Map<string, FakeOrganization>();
  readonly labels = new Map<string, Set<string>>();
  readonly seedProperties = new Map<string, { seedId: string; itemId: string }>();
  readonly comments: { key: string; body: string }[] = [];
  private nextOrganizationId = 1;
  protected failures = new Map<string, Error[]>();

  constructor(data: FakeData = { projects: [], issues: [] }) {
    this.jsmAvailable = data.jsmAvailable ?? true;
    for (const p of data.projects) this.projects.set(p.key, p);
    for (const i of data.issues) this.addIssue(i);
    for (const l of data.links ?? []) this.links.push({ ...l });
    for (const k of data.invisibleKeys ?? []) this.invisibleKeys.add(k);
    for (const k of data.slaInvisibleKeys ?? []) this.slaInvisibleKeys.add(k);
    for (const k of data.searchRejectedProjectKeys ?? []) this.searchRejectedProjectKeys.add(k);
    for (const [from, to] of Object.entries(data.movedKeys ?? {})) this.movedKeys.set(from, to);
  }

  addIssue(i: FakeIssue): StoredIssue {
    const stored: StoredIssue = {
      key: i.key,
      projectKey: i.projectKey,
      summary: i.summary,
      description: i.description ?? '',
      created: i.created ?? new Date(this.now() - 3_600_000).toISOString(),
      updated: i.updated ?? new Date(this.now()).toISOString(),
      statusName: i.statusName ?? 'Open',
      statusCategory: i.statusCategory ?? 'new',
      priorityName: i.priorityName ?? null,
      priorityId: i.priorityId,
      reporterDisplayName: i.reporterDisplayName ?? null,
      reporterAccountId: i.reporterAccountId ?? null,
      organizations: i.organizations ?? [],
      sla: i.sla ?? { kind: 'none' },
      resolutionName: i.resolutionName ?? null,
      fixVersions: i.fixVersions ?? [],
    };
    this.issues.set(stored.key, stored);
    return stored;
  }

  /** Make the next call to `method` throw `error` once. */
  failNext(method: string, error: Error): void {
    const queue = this.failures.get(method) ?? [];
    queue.push(error);
    this.failures.set(method, queue);
  }

  protected enter(method: string, detail?: string): void {
    this.callLog.push(detail === undefined ? method : `${method}:${detail}`);
    const queue = this.failures.get(method);
    const err = queue?.shift();
    if (err) throw err;
  }

  protected isVisible(key: string): boolean {
    return this.issues.has(key) && !this.invisibleKeys.has(key);
  }

  protected isServiceProject(projectKey: string): boolean {
    return this.projects.get(projectKey)?.type === 'service_desk';
  }

  protected linkedKeys(key: string): string[] {
    const out = new Set<string>();
    for (const l of this.links) {
      if (l.from === key) out.add(l.to);
      if (l.to === key) out.add(l.from);
    }
    return [...out];
  }

  async getJsmStatus(): Promise<'available' | 'missing'> {
    this.enter('getJsmStatus');
    return this.jsmAvailable ? 'available' : 'missing';
  }

  async getBug(key: string): Promise<BugView> {
    this.enter('getBug');
    const issue = this.issues.get(key);
    if (!issue || !this.isVisible(key)) throw new NotVisibleError();
    return {
      key,
      summary: issue.summary,
      priorityName: issue.priorityName,
      priorityId: issue.priorityId !== undefined ? issue.priorityId : this.standardPriorityId(issue.priorityName),
      projectType: this.projects.get(issue.projectKey)?.type ?? 'software',
      linkedIssueKeys: this.linkedKeys(key),
    };
  }

  async getRequests(keys: readonly string[]): Promise<RequestView[]> {
    this.enter('getRequests');
    const out: RequestView[] = [];
    const returned = new Set<string>();
    for (const asked of new Set(keys)) {
      const key = this.issues.has(asked) ? asked : (this.movedKeys.get(asked) ?? asked);
      const issue = this.issues.get(key);
      if (!issue || !this.isVisible(key) || returned.has(key)) continue;
      returned.add(key);
      out.push({
        key,
        projectKey: issue.projectKey,
        isServiceRequest: this.isServiceProject(issue.projectKey),
        statusCategory: issue.statusCategory,
        organizations: issue.organizations,
        reporterDisplayName: issue.reporterDisplayName,
      });
    }
    return out;
  }

  async getSla(requestKey: string): Promise<SlaSnapshot> {
    this.enter('getSla', requestKey);
    const issue = this.issues.get(requestKey);
    if (!issue || !this.isVisible(requestKey) || this.slaInvisibleKeys.has(requestKey)) throw new NotVisibleError();
    return issue.sla;
  }

  async listServiceDesks(): Promise<ServiceDesk[]> {
    this.enter('listServiceDesks');
    return [...this.projects.values()]
      .filter((p) => p.type === 'service_desk')
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((p) => ({ id: p.serviceDeskId ?? p.key, projectKey: p.key, projectName: p.name }));
  }

  async searchRequests(q: RequestSearch): Promise<CandidateView[]> {
    this.enter('searchRequests');
    if (q.projectKeys.some((k) => this.searchRejectedProjectKeys.has(k))) throw new ApiError(400, 'search rejected');
    const linked = new Set(this.linkedKeys(q.notLinkedTo));
    const cutoff = this.now() - q.createdWithinDays * 86_400_000;
    const matches = [...this.issues.values()].filter((i) => {
      if (!q.projectKeys.includes(i.projectKey) || !this.isServiceProject(i.projectKey)) return false;
      if (!this.isVisible(i.key) || i.statusCategory === 'done') return false;
      if (i.key === q.notLinkedTo || linked.has(i.key)) return false;
      if (Date.parse(i.created) < cutoff) return false;
      if (q.terms.length === 0) return true;
      const tokens = words(`${i.summary} ${i.description}`);
      return q.terms.some((term) => {
        const parts = words(term);
        return parts.length > 0 && parts.every((p) => tokens.some((t) => t.startsWith(p)));
      });
    });
    matches.sort((a, b) => Date.parse(b.created) - Date.parse(a.created) || a.key.localeCompare(b.key));
    return matches.slice(0, q.limit).map((i) => ({
      key: i.key,
      summary: i.summary,
      descriptionText: i.description,
      created: i.created,
      statusName: i.statusName,
      reporterDisplayName: i.reporterDisplayName,
      organizationNames: i.organizations.map((o) => o.name),
    }));
  }

  async getDraftFields(bugKey: string): Promise<DraftFields> {
    this.enter('getDraftFields');
    const issue = this.issues.get(bugKey);
    if (!issue || !this.isVisible(bugKey)) throw new NotVisibleError();
    return {
      summary: issue.summary,
      statusName: issue.statusName,
      statusCategory: issue.statusCategory,
      resolutionName: issue.resolutionName,
      fixVersions: issue.fixVersions.map((v) => ({ ...v })),
      updated: issue.updated,
    };
  }

  async createRelatesLink(bugKey: string, requestKey: string): Promise<void> {
    this.enter('createRelatesLink');
    if (!this.isVisible(bugKey) || !this.isVisible(requestKey)) throw new NotVisibleError();
    this.writeLog.push({ method: 'createRelatesLink', bugKey, requestKey });
    this.links.push({ from: bugKey, to: requestKey, type: 'Relates' });
  }

  // ---- DemoDataPort ----

  async isSiteAdmin(): Promise<boolean> {
    this.enter('isSiteAdmin');
    return this.asAdmin;
  }
  async canBrowseProject(projectKey: string): Promise<boolean> {
    this.enter('canBrowseProject');
    return this.projects.has(projectKey) && !this.invisibleProjectKeys.has(projectKey);
  }
  async listCreatableProjects(): Promise<CreatableProject[]> {
    this.enter('listCreatableProjects');
    return [...this.projects.values()]
      .filter((p) => p.type !== 'service_desk')
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((p) => ({ key: p.key, name: p.name }));
  }
  async findRequestType(serviceDeskId: string): Promise<string | null> {
    this.enter('findRequestType', serviceDeskId);
    const desk = [...this.projects.values()].find(
      (p) => p.type === 'service_desk' && (p.serviceDeskId ?? p.key) === serviceDeskId,
    );
    if (!desk || this.desksWithoutRequestType.has(serviceDeskId)) return null;
    return `rt-${serviceDeskId}`;
  }
  async findBugIssueType(projectKey: string): Promise<IssueTypeRef | null> {
    this.enter('findBugIssueType');
    const project = this.projects.get(projectKey);
    if (!project || project.type === 'service_desk') return null;
    return { id: '10001', name: 'Bug' };
  }
  async findPriority(names: readonly string[], fallbackIds: readonly string[]): Promise<PriorityRef | null> {
    this.enter('findPriority');
    for (const name of names) {
      const found = this.priorities.find((p) => p.name.toLowerCase() === name.toLowerCase());
      if (found) return { ...found };
    }
    for (const id of fallbackIds) {
      const found = this.priorities.find((p) => p.id === id);
      if (found) return { ...found };
    }
    return null;
  }
  private standardPriorityId(name: string | null): string | null {
    if (name === null) return null;
    return this.priorities.find((p) => p.name.toLowerCase() === name.toLowerCase())?.id ?? null;
  }
  async setPriority(key: string, priorityId: string): Promise<void> {
    this.enter('setPriority');
    const issue = this.issues.get(key);
    if (!issue || !this.isVisible(key)) throw new NotVisibleError();
    const found = this.priorities.find((p) => p.id === priorityId);
    if (this.rejectPriorityEdit || found === undefined) throw new ApiError(400);
    issue.priorityName = found.name;
    issue.priorityId = priorityId;
    this.writeLog.push({ method: 'setPriority', key, priorityId });
  }
  /** The name of the priority sent on create; a project drops an id the site does not have, so the default applies. */
  private createdPriorityName(priority: PriorityRef | null): string | null {
    const found = priority === null ? undefined : this.priorities.find((p) => p.id === priority.id);
    return found?.name ?? this.defaultPriorityName;
  }
  async createBug(input: CreateBugInput): Promise<string> {
    this.enter('createBug');
    const project = this.projects.get(input.projectKey);
    if (!project || project.type === 'service_desk') throw new ApiError(400);
    const key = this.nextKey(project.key);
    this.createIssue({
      key,
      projectKey: project.key,
      summary: input.summary,
      description: input.description,
      priorityName: this.ignorePriorityOnCreate ? this.defaultPriorityName : this.createdPriorityName(input.priority),
    });
    this.writeLog.push({ method: 'createBug', key });
    return key;
  }
  async createRequest(input: CreateRequestInput): Promise<string> {
    this.enter('createRequest');
    const project = [...this.projects.values()].find(
      (p) => p.type === 'service_desk' && (p.serviceDeskId ?? p.key) === input.serviceDeskId,
    );
    if (!project) throw new NotVisibleError();
    const key = this.nextKey(project.key);
    this.createIssue({
      key,
      projectKey: project.key,
      summary: input.summary,
      description: input.description,
    });
    this.writeLog.push({ method: 'createRequest', key });
    return key;
  }
  async setSeedMarkers(key: string, markers: SeedMarkers): Promise<void> {
    this.enter('setSeedMarkers');
    const issue = this.issues.get(key);
    if (!issue || !this.isVisible(key)) throw new NotVisibleError();
    // Same order as the live adapter: the property first, because screens do not affect properties.
    this.markerOrder.push(`${key}:property`);
    this.seedProperties.set(key, { seedId: markers.seedId, itemId: markers.itemId });
    this.markerOrder.push(`${key}:labels`);
    if (this.rejectLabels) throw new MarkersRejectedError();
    const labels = this.labels.get(key) ?? new Set<string>();
    labels.add(DEMO_LABEL);
    labels.add(`${DEMO_LABEL}-${markers.itemId}`);
    this.labels.set(key, labels);
    if (markers.organizationId !== undefined) {
      this.markerOrder.push(`${key}:organizations`);
      if (this.rejectOrganizations) throw new MarkersRejectedError();
      const org = this.organizations.get(markers.organizationId);
      if (!org) throw new ApiError(400);
      issue.organizations = [{ id: org.id, name: org.name }];
    }
    this.writeLog.push({ method: 'setSeedMarkers', key, itemId: markers.itemId });
  }
  async readSeedEvidence(key: string): Promise<SeedEvidence> {
    this.enter('readSeedEvidence');
    const issue = this.issues.get(key);
    if (!issue || !this.isVisible(key)) throw new NotVisibleError();
    const property = this.seedProperties.get(key);
    return {
      property: property ? { ...property } : undefined,
      reporterAccountId: issue.reporterAccountId,
      created: issue.created,
      projectKey: issue.projectKey,
    };
  }
  async findBySeedLabel(): Promise<string[]> {
    this.enter('findBySeedLabel');
    return [...this.labels.entries()]
      .filter(([key, set]) => set.has(DEMO_LABEL) && this.isVisible(key))
      .map(([key]) => key)
      .sort();
  }
  async findBySummary(
    projectKey: string,
    summary: string,
    createdSinceMs: number,
    reporter: 'current-user' | 'any' = 'current-user',
  ): Promise<string[]> {
    this.enter('findBySummary');
    return [...this.issues.values()]
      .filter(
        (i) =>
          i.projectKey === projectKey &&
          i.summary === summary &&
          (reporter === 'any' || i.reporterAccountId === this.accountId) &&
          Date.parse(i.created) >= createdSinceMs &&
          this.isVisible(i.key),
      )
      .map((i) => i.key)
      .sort();
  }
  async findOrganizationByName(name: string): Promise<OrganizationRef | undefined> {
    this.enter('findOrganizationByName');
    const org = [...this.organizations.values()].find((o) => o.name === name);
    return org ? { id: org.id, name: org.name } : undefined;
  }
  async listOrganizations(): Promise<OrganizationRef[]> {
    this.enter('listOrganizations');
    return [...this.organizations.values()].map((o) => ({ id: o.id, name: o.name }));
  }
  async createOrganization(name: string, serviceDeskId: string): Promise<OrganizationRef> {
    this.enter('createOrganization');
    // Live JSM rejects an organization name that already exists.
    if ([...this.organizations.values()].some((o) => o.name === name)) throw new ApiError(400);
    const id = String(this.nextOrganizationId++);
    this.organizations.set(id, { id, name, userCount: 0 });
    this.writeLog.push({ method: 'createOrganization', id, serviceDeskId });
    return { id, name };
  }
  async countOrganizationUsers(organizationId: string): Promise<number> {
    this.enter('countOrganizationUsers');
    const org = this.organizations.get(organizationId);
    if (!org) throw new NotVisibleError();
    return org.userCount;
  }
  async deleteOrganization(organizationId: string): Promise<void> {
    this.enter('deleteOrganization');
    if (!this.organizations.delete(organizationId)) throw new NotVisibleError();
    this.writeLog.push({ method: 'deleteOrganization', id: organizationId });
  }
  async addPublicComment(requestKey: string, body: string): Promise<void> {
    this.enter('addPublicComment');
    if (!this.isVisible(requestKey)) throw new NotVisibleError();
    this.comments.push({ key: requestKey, body });
    this.writeLog.push({ method: 'addPublicComment', key: requestKey });
  }
  async moveToWaitingForCustomer(requestKey: string): Promise<boolean> {
    this.enter('moveToWaitingForCustomer');
    if (!this.isVisible(requestKey)) throw new NotVisibleError();
    if (!this.waitingTransitionKeys.has(requestKey)) return false;
    const issue = this.issues.get(requestKey);
    if (issue) {
      issue.statusName = 'Waiting for customer';
      issue.statusCategory = 'indeterminate';
      issue.sla = { kind: 'paused' };
    }
    this.writeLog.push({ method: 'moveToWaitingForCustomer', key: requestKey });
    return true;
  }
  async deleteIssue(key: string): Promise<void> {
    this.enter('deleteIssue');
    if (!this.isVisible(key)) throw new NotVisibleError();
    this.issues.delete(key);
    this.labels.delete(key);
    this.seedProperties.delete(key);
    for (let i = this.links.length - 1; i >= 0; i--) {
      if (this.links[i].from === key || this.links[i].to === key) this.links.splice(i, 1);
    }
    this.writeLog.push({ method: 'deleteIssue', key });
  }
  private nextKey(projectKey: string): string {
    let max = 0;
    for (const k of this.issues.keys()) {
      if (k.startsWith(`${projectKey}-`)) max = Math.max(max, Number(k.slice(projectKey.length + 1)) || 0);
    }
    return `${projectKey}-${max + 1}`;
  }
  private createIssue(i: FakeIssue): void {
    this.addIssue({
      ...i,
      created: new Date(this.now()).toISOString(),
      reporterAccountId: this.accountId,
    });
  }
}
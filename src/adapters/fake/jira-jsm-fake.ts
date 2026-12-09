import {
  NotVisibleError,
  type BugView,
  type CandidateView,
  type DraftFields,
  type JiraJsmPort,
  type RequestSearch,
  type RequestView,
  type ServiceDesk,
} from '../../ports/jira-jsm';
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
}

export type FakeWrite = { method: string; [field: string]: unknown };

export type StoredIssue = Required<Omit<FakeIssue, 'description'>> & { description: string };

export const FAKE_NOW_MS = Date.UTC(2026, 11, 15, 10, 0, 0);

const WORD = /[a-z0-9]+/g;
const words = (text: string): string[] => text.toLowerCase().match(WORD) ?? [];

/** In-memory test double for JiraJsmPort. The demo-data methods are added by the seeder seam. */
export class InMemoryJiraJsm implements JiraJsmPort {
  jsmAvailable: boolean;
  readonly projects = new Map<string, FakeProject>();
  readonly issues = new Map<string, StoredIssue>();
  readonly links: FakeLink[] = [];
  readonly invisibleKeys = new Set<string>();
  readonly writeLog: FakeWrite[] = [];
  /** Every port call as method or method:detail, in order. */
  readonly callLog: string[] = [];
  now: () => number = () => FAKE_NOW_MS;
  protected failures = new Map<string, Error[]>();

  constructor(data: FakeData = { projects: [], issues: [] }) {
    this.jsmAvailable = data.jsmAvailable ?? true;
    for (const p of data.projects) this.projects.set(p.key, p);
    for (const i of data.issues) this.addIssue(i);
    for (const l of data.links ?? []) this.links.push({ ...l });
    for (const k of data.invisibleKeys ?? []) this.invisibleKeys.add(k);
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
      projectType: this.projects.get(issue.projectKey)?.type ?? 'software',
      linkedIssueKeys: this.linkedKeys(key),
    };
  }

  async getRequests(keys: readonly string[]): Promise<RequestView[]> {
    this.enter('getRequests');
    const out: RequestView[] = [];
    for (const key of keys) {
      const issue = this.issues.get(key);
      if (!issue || !this.isVisible(key)) continue;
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
    if (!issue || !this.isVisible(requestKey)) throw new NotVisibleError();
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
}

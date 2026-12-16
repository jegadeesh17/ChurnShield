/**
 * The seeder's write surface. Kept apart from JiraJsmPort so that only the
 * seeder, the admin resolver and the adapters can create or delete work items.
 * Every method runs as the current user. Signatures use plain data only.
 */
export interface CreatableProject {
  key: string;
  name: string;
}
export interface IssueTypeRef {
  id: string;
  name: string;
}
/** A priority as the site spells it, with the id Jira gives it. */
export interface PriorityRef {
  id: string;
  name: string;
}
export interface CreateBugInput {
  projectKey: string;
  issueTypeId: string;
  summary: string;
  description: string;
  priority: PriorityRef | null; // null = leave the project default; sent as { id }
}
export interface CreateRequestInput {
  serviceDeskId: string;
  requestTypeId: string;
  summary: string;
  description: string;
}
export interface SeedMarkers {
  seedId: string;
  itemId: string;
  organizationId?: string; // sets the Organizations field when present
}
export interface SeedEvidence {
  property: { seedId: string; itemId: string } | undefined; // the churnshield-seed issue property
  reporterAccountId: string | null;
  created: string; // ISO
  projectKey: string;
}
export interface OrganizationRef {
  id: string;
  name: string;
}
export interface DemoDataPort {
  /** True when the current user holds the ADMINISTER permission. */
  isSiteAdmin(): Promise<boolean>;
  /** True when the current user holds BROWSE_PROJECTS on the project. A project that does not exist or cannot be seen is false. */
  canBrowseProject(projectKey: string): Promise<boolean>;
  /** Non-service projects the user can create work items in. */
  listCreatableProjects(): Promise<CreatableProject[]>;
  /** A request type of the service desk whose only required fields are summary and description. */
  findRequestType(serviceDeskId: string): Promise<string | null>;
  /** The project's "Bug" issue type, else its first standard type. */
  findBugIssueType(projectKey: string): Promise<IssueTypeRef | null>;
  /**
   * The first of `names` (case-insensitive) that exists on the site, as the site spells it; else the first of
   * `fallbackIds` that exists (a renamed or translated system priority); else null.
   */
  findPriority(names: readonly string[], fallbackIds: readonly string[]): Promise<PriorityRef | null>;
  createBug(input: CreateBugInput): Promise<string>;
  /** Sets the priority of a work item the seeder created. Throws ApiError when the project rejects the edit. */
  setPriority(key: string, priorityId: string): Promise<void>;
  createRequest(input: CreateRequestInput): Promise<string>;
  /** Sets the demo labels, the churnshield-seed property and, when given, the Organizations field. */
  setSeedMarkers(key: string, markers: SeedMarkers): Promise<void>;
  /** Throws NotVisibleError for a key that does not exist or cannot be viewed. */
  readSeedEvidence(key: string): Promise<SeedEvidence>;
  /** Keys carrying the churnshield-demo label. Evidence only, never authority to delete. */
  findBySeedLabel(): Promise<string[]>;
  /**
   * Work items in the project with this exact summary, created at or after `createdSinceMs`. `reporter` 'current-user'
   * (the default) keeps only items the current user reported and is what recovery adopts from; 'any' drops that
   * condition and is used only to report possible leftovers, never to adopt or delete.
   */
  findBySummary(
    projectKey: string,
    summary: string,
    createdSinceMs: number,
    reporter?: 'current-user' | 'any',
  ): Promise<string[]>;
  findOrganizationByName(name: string): Promise<OrganizationRef | undefined>;
  /** Every organization on the site, read once. Throws NotVisibleError when the list cannot be viewed (403 or 404). */
  listOrganizations(): Promise<OrganizationRef[]>;
  /** Creates the organization and adds it to the service desk. */
  createOrganization(name: string, serviceDeskId: string): Promise<OrganizationRef>;
  countOrganizationUsers(organizationId: string): Promise<number>;
  deleteOrganization(organizationId: string): Promise<void>;
  addPublicComment(requestKey: string, body: string): Promise<void>;
  /** False when the request has no "Waiting for customer" transition. */
  moveToWaitingForCustomer(requestKey: string): Promise<boolean>;
  /** Throws NotVisibleError for an unknown key. */
  deleteIssue(key: string): Promise<void>;
}

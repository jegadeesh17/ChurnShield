import { describe, expect, it } from 'vitest';
import type { DemoDataPort } from '../../src/ports/demo-data';
import { NotVisibleError, type JiraJsmPort } from '../../src/ports/jira-jsm';
import type { ScenarioName } from './scenarios';

type Port = DemoDataPort & JiraJsmPort;

const ENG = 'ENG';
const SERVICE_DESK_ID = '1';

/**
 * Behaviour every DemoDataPort adapter must show. Run against the in-memory fake
 * and against the live adapter replaying recorded fixtures.
 */
export function runDemoDataContract(
  adapterName: string,
  makePort: (scenario: ScenarioName) => Port,
  /** DemoDataPort methods the adapter implements. A test runs only when every method it uses is listed. Default: all. */
  methods?: readonly (keyof DemoDataPort)[],
): void {
  const test = (uses: readonly (keyof DemoDataPort)[], name: string, fn: () => Promise<void>): void => {
    if (!methods || uses.every((m) => methods.includes(m))) it(name, fn);
  };
  const fresh = () => makePort('three-linked');
  const newBug = (port: Port) =>
    port.createBug({
      projectKey: ENG,
      issueTypeId: '10001',
      summary: 'Seeded bug',
      description: 'Demo data created by ChurnShield.',
      priority: { id: '4', name: 'Low' },
    });
  const newRequest = (port: Port, summary = 'Seeded request') =>
    port.createRequest({
      serviceDeskId: SERVICE_DESK_ID,
      requestTypeId: 'rt-1',
      summary,
      description: 'Demo data created by ChurnShield.',
    });

  describe(`DemoDataPort contract: ${adapterName}`, () => {
    test(['isSiteAdmin'], 'isSiteAdmin reports whether the user can administer Jira', async () => {
      expect(await fresh().isSiteAdmin()).toBe(true);
    });

    test(['canBrowseProject'], 'AC-82: canBrowseProject is true for a project the user can see and false for an unknown one', async () => {
      const port = fresh();
      expect(await port.canBrowseProject(ENG)).toBe(true);
      expect(await port.canBrowseProject('SUP')).toBe(true);
      expect(await port.canBrowseProject('NOPE')).toBe(false);
    });

    test(['listCreatableProjects'], 'listCreatableProjects lists engineering projects and no service project', async () => {
      const projects = await fresh().listCreatableProjects();
      expect(projects.map((p) => p.key)).toContain(ENG);
      expect(projects.map((p) => p.key)).not.toContain('SUP');
    });

    test(['findRequestType'], 'findRequestType returns a request type id for a service desk and null for an unknown one', async () => {
      const port = fresh();
      expect(await port.findRequestType(SERVICE_DESK_ID)).toEqual(expect.any(String));
      expect(await port.findRequestType('does-not-exist')).toBeNull();
    });

    test(['findBugIssueType'], 'findBugIssueType returns the Bug type for an engineering project and null for a service project', async () => {
      const port = fresh();
      expect(await port.findBugIssueType(ENG)).toEqual({ id: expect.any(String), name: 'Bug' });
      expect(await port.findBugIssueType('SUP')).toBeNull();
    });

    test(['findPriority'], 'findPriority returns the first listed priority that exists, as the site spells it, with its id', async () => {
      const port = fresh();
      expect(await port.findPriority(['nonexistent', 'low', 'Lowest'], [])).toEqual({ id: '4', name: 'Low' });
      expect(await port.findPriority(['nonexistent'], [])).toBeNull();
    });

    test(['findPriority'], 'AC-73: findPriority falls back to the first listed id the site has, and a name match wins over an id', async () => {
      const port = fresh();
      expect(await port.findPriority(['nonexistent'], ['4', '5'])).toEqual({ id: '4', name: 'Low' });
      expect(await port.findPriority(['nonexistent'], ['99', '5'])).toEqual({ id: '5', name: 'Lowest' });
      expect(await port.findPriority(['Lowest'], ['4'])).toEqual({ id: '5', name: 'Lowest' });
      expect(await port.findPriority(['nonexistent'], ['99'])).toBeNull();
    });

    test(['createBug'], 'createBug returns a key in the engineering project and the bug can be read back', async () => {
      const port = fresh();
      const key = await newBug(port);
      expect(key).toMatch(/^ENG-\d+$/);
      expect((await port.getBug(key)).priorityName).toBe('Low');
    });

    test(['createBug', 'findPriority', 'setPriority'], 'setPriority changes the priority of a work item and getBug shows it', async () => {
      const port = fresh();
      const key = await port.createBug({
        projectKey: ENG, issueTypeId: '10001', summary: 'Seeded bug', description: 'text', priority: { id: '2', name: 'High' },
      });
      const low = await port.findPriority(['Low'], []);
      if (low === null) throw new Error('the scenario has no Low priority');
      await port.setPriority(key, low.id);
      expect((await port.getBug(key)).priorityName).toBe('Low');
    });

    test(['setPriority'], 'setPriority throws NotVisibleError for an unknown key', async () => {
      await expect(fresh().setPriority('ENG-9999', '4')).rejects.toBeInstanceOf(NotVisibleError);
    });

    test(['createRequest'], 'createRequest returns a key in the service project and the request is a service request', async () => {
      const port = fresh();
      const key = await newRequest(port);
      expect(key).toMatch(/^SUP-\d+$/);
      const [request] = await port.getRequests([key]);
      expect(request.isServiceRequest).toBe(true);
    });

    test(['createRequest', 'readSeedEvidence'], 'readSeedEvidence returns an undefined property when no markers were set', async () => {
      const port = fresh();
      const key = await newRequest(port);
      const evidence = await port.readSeedEvidence(key);
      expect(evidence.property).toBeUndefined();
      expect(evidence.projectKey).toBe('SUP');
    });

    test(['createRequest', 'setSeedMarkers', 'readSeedEvidence'], 'setSeedMarkers is read back by readSeedEvidence with reporter, created time and project', async () => {
      const port = fresh();
      const key = await newRequest(port);
      await port.setSeedMarkers(key, { seedId: 'seed-1', itemId: 'U1' });
      const evidence = await port.readSeedEvidence(key);
      expect(evidence.property).toEqual({ seedId: 'seed-1', itemId: 'U1' });
      expect(evidence.reporterAccountId).toEqual(expect.any(String));
      expect(Number.isNaN(Date.parse(evidence.created))).toBe(false);
      expect(evidence.projectKey).toBe('SUP');
    });

    test(['createOrganization', 'createRequest', 'setSeedMarkers'], 'setSeedMarkers sets the Organizations field when an organization is given', async () => {
      const port = fresh();
      const org = await port.createOrganization('Acme Analytics [demo]', SERVICE_DESK_ID);
      const key = await newRequest(port);
      await port.setSeedMarkers(key, { seedId: 'seed-1', itemId: 'U1', organizationId: org.id });
      const [request] = await port.getRequests([key]);
      expect(request.organizations.map((o) => o.id)).toEqual([org.id]);
    });

    test(['setSeedMarkers'], 'setSeedMarkers throws NotVisibleError for an unknown key and sets nothing', async () => {
      const port = fresh();
      await expect(port.setSeedMarkers('SUP-9999', { seedId: 'seed-1', itemId: 'U1' })).rejects.toBeInstanceOf(NotVisibleError);
      expect(await port.findBySeedLabel()).toEqual([]);
    });

    test(['readSeedEvidence'], 'readSeedEvidence throws NotVisibleError for an unknown key', async () => {
      await expect(fresh().readSeedEvidence('SUP-9999')).rejects.toBeInstanceOf(NotVisibleError);
    });

    test(['createRequest', 'setSeedMarkers', 'findBySeedLabel'], 'findBySeedLabel returns marked work items only', async () => {
      const port = fresh();
      const marked = await newRequest(port, 'Marked');
      await newRequest(port, 'Unmarked');
      await port.setSeedMarkers(marked, { seedId: 'seed-1', itemId: 'U1' });
      expect(await port.findBySeedLabel()).toEqual([marked]);
    });

    test(['createRequest', 'findBySummary'], 'findBySummary matches the exact summary reported by the current user and created since the cutoff', async () => {
      const port = fresh();
      const key = await newRequest(port, 'Exact summary');
      await newRequest(port, 'Exact summary and more');
      expect(await port.findBySummary('SUP', 'Exact summary', 0)).toEqual([key]);
      expect(await port.findBySummary('SUP', 'Exact summary', Date.UTC(2100, 0, 1))).toEqual([]);
      expect(await port.findBySummary(ENG, 'Exact summary', 0)).toEqual([]);
    });

    test(['createRequest', 'findBySummary'], 'AC-83: findBySummary with reporter any applies the same summary, project and date checks', async () => {
      const port = fresh();
      const key = await newRequest(port, 'Exact summary');
      await newRequest(port, 'Exact summary and more');
      expect(await port.findBySummary('SUP', 'Exact summary', 0, 'any')).toEqual([key]);
      expect(await port.findBySummary('SUP', 'Exact summary', 0, 'current-user')).toEqual([key]);
      expect(await port.findBySummary('SUP', 'Exact summary', Date.UTC(2100, 0, 1), 'any')).toEqual([]);
      expect(await port.findBySummary(ENG, 'Exact summary', 0, 'any')).toEqual([]);
    });

    test(['findOrganizationByName', 'createOrganization', 'countOrganizationUsers', 'deleteOrganization'], 'organizations can be created, found, counted and deleted; a new one has no users', async () => {
      const port = fresh();
      expect(await port.findOrganizationByName('Globex Retail [demo]')).toBeUndefined();
      const org = await port.createOrganization('Globex Retail [demo]', SERVICE_DESK_ID);
      expect(await port.findOrganizationByName('Globex Retail [demo]')).toEqual(org);
      expect(await port.countOrganizationUsers(org.id)).toBe(0);
      await port.deleteOrganization(org.id);
      expect(await port.findOrganizationByName('Globex Retail [demo]')).toBeUndefined();
    });

    test(['listOrganizations', 'createOrganization', 'deleteOrganization'], 'listOrganizations returns every organization with its id and name', async () => {
      const port = fresh();
      expect(await port.listOrganizations()).toEqual([]);
      const first = await port.createOrganization('Globex Retail [demo]', SERVICE_DESK_ID);
      const second = await port.createOrganization('Initech [demo]', SERVICE_DESK_ID);
      const listed = await port.listOrganizations();
      expect(listed).toHaveLength(2);
      expect(listed).toEqual(expect.arrayContaining([first, second]));
      await port.deleteOrganization(first.id);
      expect(await port.listOrganizations()).toEqual([second]);
    });

    test(['createRequest', 'addPublicComment'], 'addPublicComment succeeds on a request and throws NotVisibleError on an unknown key', async () => {
      const port = fresh();
      const key = await newRequest(port);
      await expect(port.addPublicComment(key, 'Thanks, we are investigating.')).resolves.toBeUndefined();
      await expect(port.addPublicComment('SUP-9999', 'x')).rejects.toBeInstanceOf(NotVisibleError);
    });

    test(['createRequest', 'moveToWaitingForCustomer'], 'moveToWaitingForCustomer reports whether the transition was available', async () => {
      const port = fresh();
      const key = await newRequest(port);
      expect(typeof (await port.moveToWaitingForCustomer(key))).toBe('boolean');
    });

    test(['createBug', 'deleteIssue'], 'deleteIssue removes the work item and throws NotVisibleError for an unknown key', async () => {
      const port = fresh();
      const key = await newBug(port);
      await port.deleteIssue(key);
      await expect(port.getBug(key)).rejects.toBeInstanceOf(NotVisibleError);
      await expect(port.deleteIssue(key)).rejects.toBeInstanceOf(NotVisibleError);
      await expect(port.deleteIssue('ENG-9999')).rejects.toBeInstanceOf(NotVisibleError);
    });
  });
}

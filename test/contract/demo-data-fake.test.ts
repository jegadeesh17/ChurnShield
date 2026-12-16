import { describe, expect, it } from 'vitest';
import { FAKE_ACCOUNT_ID, FAKE_NOW_MS, InMemoryJiraJsm } from '../../src/adapters/fake/jira-jsm-fake';
import { ApiError, NotVisibleError, TransientApiError } from '../../src/ports/jira-jsm';
import { runDemoDataContract } from './demo-data.contract';
import { SCENARIOS, type ScenarioName } from './scenarios';

const make = (name: ScenarioName = 'three-linked') => new InMemoryJiraJsm(structuredClone(SCENARIOS[name]));

runDemoDataContract('in-memory fake', make);

const request = (fake: InMemoryJiraJsm, summary = 'Seeded request') =>
  fake.createRequest({ serviceDeskId: '1', requestTypeId: 'rt-1', summary, description: 'text' });

describe('in-memory fake demo-data specifics', () => {
  it('isSiteAdmin follows the asAdmin flag', async () => {
    const fake = make();
    fake.asAdmin = false;
    expect(await fake.isSiteAdmin()).toBe(false);
  });

  it('created issues get the fake account as reporter and the clock time as created', async () => {
    const fake = make();
    const key = await request(fake);
    const evidence = await fake.readSeedEvidence(key);
    expect(evidence.reporterAccountId).toBe(FAKE_ACCOUNT_ID);
    expect(Date.parse(evidence.created)).toBe(FAKE_NOW_MS);
  });

  it('moveToWaitingForCustomer returns false when the transition is absent and pauses the SLA when present', async () => {
    const fake = make();
    const key = await request(fake);
    expect(await fake.moveToWaitingForCustomer(key)).toBe(false);
    fake.waitingTransitionKeys.add(key);
    expect(await fake.moveToWaitingForCustomer(key)).toBe(true);
    expect(await fake.getSla(key)).toEqual({ kind: 'paused' });
  });

  it('findRequestType returns null for a desk without a suitable request type', async () => {
    const fake = make();
    fake.desksWithoutRequestType.add('1');
    expect(await fake.findRequestType('1')).toBeNull();
  });

  it('every write is appended to the write log', async () => {
    const fake = make();
    const bug = await fake.createBug({
      projectKey: 'ENG', issueTypeId: '10001', summary: 'Bug', description: 'text', priority: null,
    });
    const key = await request(fake);
    const org = await fake.createOrganization('Org [demo]', '1');
    await fake.setSeedMarkers(key, { seedId: 's', itemId: 'U1', organizationId: org.id });
    await fake.addPublicComment(key, 'hello');
    await fake.createRelatesLink(bug, key);
    await fake.deleteIssue(key);
    await fake.deleteOrganization(org.id);
    expect(fake.writeLog.map((w) => w.method)).toEqual([
      'createBug', 'createRequest', 'createOrganization', 'setSeedMarkers',
      'addPublicComment', 'createRelatesLink', 'deleteIssue', 'deleteOrganization',
    ]);
  });

  it('ignorePriorityOnCreate gives the bug the default priority, and rejectPriorityEdit makes setPriority fail without changing it', async () => {
    const fake = make();
    fake.ignorePriorityOnCreate = true;
    fake.defaultPriorityName = 'Medium';
    const key = await fake.createBug({
      projectKey: 'ENG', issueTypeId: '10001', summary: 'Bug', description: 'text', priority: { id: '4', name: 'Low' },
    });
    expect((await fake.getBug(key)).priorityName).toBe('Medium');
    fake.rejectPriorityEdit = true;
    await expect(fake.setPriority(key, '4')).rejects.toBeInstanceOf(ApiError);
    expect((await fake.getBug(key)).priorityName).toBe('Medium');
    expect(fake.writeLog.some((w) => w.method === 'setPriority')).toBe(false);
  });

  it('setPriority rejects an id the site does not have, and a successful edit is written to the log', async () => {
    const fake = make();
    const key = await fake.createBug({
      projectKey: 'ENG', issueTypeId: '10001', summary: 'Bug', description: 'text', priority: { id: '2', name: 'High' },
    });
    await expect(fake.setPriority(key, '99')).rejects.toBeInstanceOf(ApiError);
    await fake.setPriority(key, '4');
    expect(fake.writeLog.filter((w) => w.method === 'setPriority')).toEqual([{ method: 'setPriority', key, priorityId: '4' }]);
  });

  it('the default priorities carry the real system ids, and findPriority reads a renamed site by id', async () => {
    const fake = make();
    expect(fake.priorities).toEqual([
      { id: '1', name: 'Highest' },
      { id: '2', name: 'High' },
      { id: '3', name: 'Medium' },
      { id: '4', name: 'Low' },
      { id: '5', name: 'Lowest' },
    ]);
    fake.priorities = [{ id: '2', name: 'Hoch' }, { id: '4', name: 'Niedrig' }];
    expect(await fake.findPriority(['Low', 'Lowest'], ['4', '5'])).toEqual({ id: '4', name: 'Niedrig' });
    expect(await fake.findPriority(['Low', 'Lowest'], ['5'])).toBeNull();
  });

  it('createBug with an id the site does not have creates the bug with the default priority', async () => {
    const fake = make();
    fake.defaultPriorityName = 'Medium';
    const key = await fake.createBug({
      projectKey: 'ENG', issueTypeId: '10001', summary: 'Bug', description: 'text', priority: { id: '99', name: 'Ghost' },
    });
    expect((await fake.getBug(key)).priorityName).toBe('Medium');
  });

  it('deleteIssue also removes the links of the deleted issue', async () => {
    const fake = make();
    await fake.deleteIssue('SUP-1');
    expect((await fake.getBug('ENG-1')).linkedIssueKeys.sort()).toEqual(['SUP-2', 'SUP-3']);
  });

  it('countOrganizationUsers reflects users added to the organization', async () => {
    const fake = make();
    const org = await fake.createOrganization('Org [demo]', '1');
    const stored = fake.organizations.get(org.id);
    if (stored) stored.userCount = 2;
    expect(await fake.countOrganizationUsers(org.id)).toBe(2);
    await expect(fake.countOrganizationUsers('999')).rejects.toBeInstanceOf(NotVisibleError);
  });

  it('failNext injects an error into a demo-data method once', async () => {
    const fake = make();
    fake.failNext('deleteIssue', new TransientApiError());
    await expect(fake.deleteIssue('SUP-1')).rejects.toBeInstanceOf(TransientApiError);
    await expect(fake.deleteIssue('SUP-1')).resolves.toBeUndefined();
  });

  it('numbers new issues after the highest existing key of the project', async () => {
    const fake = make();
    expect(await request(fake)).toBe('SUP-4');
    expect(await request(fake)).toBe('SUP-5');
  });
});

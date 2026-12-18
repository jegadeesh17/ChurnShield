import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryJiraJsm } from '../../src/adapters/fake/jira-jsm-fake';
import { DATASET, ORGANIZATION_NAMES } from '../../src/services/seeder/dataset';
import { loadLedger, saveLedger, type SeedLedger } from '../../src/services/seeder/ledger';
import { createSeeder, orgItemId, type SeedProgress, type SeedTarget } from '../../src/services/seeder/seeder';
import { SEED_NOTHING_TO_REMOVE_FOUND, SEED_REMOVED_WITH_SKIPPED } from '../../src/shared/messages';
import { MemoryStore } from '../../src/storage/kv';
const TARGET: SeedTarget = { serviceDeskId: '1', engineeringProjectKey: 'PLAT' };
const NOW = Date.parse('2026-12-15T10:00:00Z');
function setup() {
  const fake = new InMemoryJiraJsm({
    projects: [
      { key: 'ITS', name: 'IT Support', type: 'service_desk' as const, serviceDeskId: '1' },
      { key: 'PLAT', name: 'Platform', type: 'software' as const },
      { key: 'OTHER', name: 'Other project', type: 'software' as const },
    ],
    issues: [],
  });
  fake.now = () => NOW;
  fake.accountId = 'acct-1';
  const store = new MemoryStore();
  let n = 0;
  const seeder = createSeeder({ port: fake, store, clock: () => NOW, newId: () => `id-${++n}`, accountId: 'acct-1' });
  return { fake, store, seeder };
}
type Seeder = ReturnType<typeof setup>['seeder'];
async function loadAll(seeder: Seeder): Promise<SeedProgress> {
  for (let i = 0; i < 100; i++) {
    const progress = await seeder.loadStep(TARGET);
    if (progress.done) return progress;
  }
  throw new Error('load did not finish');
}
async function removeAll(seeder: Seeder): Promise<SeedProgress> {
  for (let i = 0; i < 100; i++) {
    const progress = await seeder.removeStep();
    if (progress.done) return progress;
  }
  throw new Error('removal did not finish');
}
async function ledgerOf(store: MemoryStore): Promise<SeedLedger> {
  const ledger = await loadLedger(store);
  if (!ledger) throw new Error('no ledger');
  return ledger;
}
const deletedKeys = (fake: InMemoryJiraJsm): string[] =>
  fake.writeLog.filter((w) => w.method === 'deleteIssue').map((w) => w.key as string);
beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());
describe('seeder removal deletion proof (AC-36)', () => {
  it('does not delete a foreign issue that carries a forged churnshield-seed property and label, and reports it', async () => {
    const { fake, store, seeder } = setup();
    await loadAll(seeder);
    const ledger = await ledgerOf(store);
    fake.addIssue({ key: 'PLAT-900', projectKey: 'PLAT', summary: 'Someone else bug', reporterAccountId: 'acct-1' });
    fake.labels.set('PLAT-900', new Set(['churnshield-demo', 'churnshield-demo-U1']));
    fake.seedProperties.set('PLAT-900', { seedId: ledger.seedId, itemId: 'U1' });
    const progress = await removeAll(seeder);
    expect(fake.issues.has('PLAT-900')).toBe(true);
    expect(deletedKeys(fake)).not.toContain('PLAT-900');
    expect(progress.message).toBe(SEED_REMOVED_WITH_SKIPPED);
    expect(progress.status.foundNotDeleted).toEqual(['PLAT-900']);
    expect(deletedKeys(fake)).toHaveLength(DATASET.length);
  });
  it('does not delete an issue whose property is correct but whose reporter is someone else', async () => {
    const { fake, store, seeder } = setup();
    await loadAll(seeder);
    const key = (await ledgerOf(store)).items.U1.key as string;
    const issue = fake.issues.get(key);
    if (issue) issue.reporterAccountId = 'someone-else';
    const progress = await removeAll(seeder);
    expect(fake.issues.has(key)).toBe(true);
    expect(deletedKeys(fake)).not.toContain(key);
    expect(progress.message).toBe(SEED_REMOVED_WITH_SKIPPED);
    expect(progress.status.foundNotDeleted).toEqual([key]);
    expect(fake.issues.size).toBe(1);
  });
  it('does not delete an issue with no reporter', async () => {
    const { fake, store, seeder } = setup();
    await loadAll(seeder);
    const key = (await ledgerOf(store)).items.U3.key as string;
    const issue = fake.issues.get(key);
    if (issue) issue.reporterAccountId = null;
    const progress = await removeAll(seeder);
    expect(fake.issues.has(key)).toBe(true);
    expect(progress.status.foundNotDeleted).toEqual([key]);
  });
  it('does not delete an issue created before the item started', async () => {
    const { fake, store, seeder } = setup();
    await loadAll(seeder);
    const key = (await ledgerOf(store)).items.U2.key as string;
    const issue = fake.issues.get(key);
    if (issue) issue.created = new Date(NOW - 1_000).toISOString();
    const progress = await removeAll(seeder);
    expect(fake.issues.has(key)).toBe(true);
    expect(deletedKeys(fake)).not.toContain(key);
    expect(progress.status.foundNotDeleted).toEqual([key]);
  });
  it('does not delete an issue in a project the ledger did not record', async () => {
    const { fake, store, seeder } = setup();
    await loadAll(seeder);
    const key = (await ledgerOf(store)).items.U1.key as string;
    const issue = fake.issues.get(key);
    if (issue) issue.projectKey = 'OTHER';
    const progress = await removeAll(seeder);
    expect(fake.issues.has(key)).toBe(true);
    expect(progress.status.foundNotDeleted).toEqual([key]);
  });
  it.each([
    ['another seed id', { seedId: 'forged-seed', itemId: 'U5' }],
    ['another item id', { seedId: '', itemId: 'U4' }],
  ])('does not delete an issue whose property carries %s', async (_name, property) => {
    const { fake, store, seeder } = setup();
    await loadAll(seeder);
    const ledger = await ledgerOf(store);
    const key = ledger.items.U5.key as string;
    fake.seedProperties.set(key, { ...property, seedId: property.seedId || ledger.seedId });
    const progress = await removeAll(seeder);
    expect(fake.issues.has(key)).toBe(true);
    expect(progress.status.foundNotDeleted).toEqual([key]);
  });
  it('does not delete an issue that lost its property', async () => {
    const { fake, store, seeder } = setup();
    await loadAll(seeder);
    const key = (await ledgerOf(store)).items.D1.key as string;
    fake.seedProperties.delete(key);
    const progress = await removeAll(seeder);
    expect(fake.issues.has(key)).toBe(true);
    expect(progress.status.foundNotDeleted).toEqual([key]);
  });
  it('deletes nothing when there is no ledger, and reports labelled issues as found, not deleted', async () => {
    const { fake, seeder } = setup();
    fake.addIssue({ key: 'ITS-70', projectKey: 'ITS', summary: 'Labelled by someone', reporterAccountId: 'acct-1' });
    fake.labels.set('ITS-70', new Set(['churnshield-demo']));
    fake.seedProperties.set('ITS-70', { seedId: 'forged', itemId: 'U1' });
    const progress = await removeAll(seeder);
    expect(progress.message).toBe(SEED_NOTHING_TO_REMOVE_FOUND);
    expect(progress.status.foundNotDeleted).toEqual(['ITS-70']);
    expect(fake.writeLog).toEqual([]);
    expect(fake.issues.has('ITS-70')).toBe(true);
  });
  it('does not delete an organization that has customers and reports it', async () => {
    const { fake, store, seeder } = setup();
    await loadAll(seeder);
    const orgId = (await ledgerOf(store)).items[orgItemId(ORGANIZATION_NAMES[0])].orgId as string;
    const org = fake.organizations.get(orgId);
    if (org) org.userCount = 2;
    const progress = await removeAll(seeder);
    expect(fake.organizations.has(orgId)).toBe(true);
    expect(fake.organizations.size).toBe(1);
    expect(progress.message).toBe(SEED_REMOVED_WITH_SKIPPED);
    expect(progress.status.foundNotDeleted).toEqual([ORGANIZATION_NAMES[0]]);
    expect(fake.issues.size).toBe(0);
  });
  it('does not delete an organization the ledger says the seeder did not create', async () => {
    const { fake, store, seeder } = setup();
    await loadAll(seeder);
    const ledger = await ledgerOf(store);
    const id = orgItemId(ORGANIZATION_NAMES[1]);
    const orgId = ledger.items[id].orgId as string;
    await saveLedger(store, { ...ledger, items: { ...ledger.items, [id]: { ...ledger.items[id], createdByUs: false } } });
    const progress = await removeAll(seeder);
    expect(fake.organizations.has(orgId)).toBe(true);
    expect(fake.organizations.size).toBe(1);
    expect(progress.status.foundNotDeleted).toEqual([ORGANIZATION_NAMES[1]]);
    expect(fake.writeLog.filter((w) => w.method === 'deleteOrganization' && w.id === orgId)).toEqual([]);
  });
  it('deletes only keys the ledger recorded when a labelled twin of a seeded item exists', async () => {
    const { fake, seeder } = setup();
    await loadAll(seeder);
    fake.addIssue({ key: 'ITS-800', projectKey: 'ITS', summary: DATASET[1].summary, reporterAccountId: 'acct-1' });
    fake.labels.set('ITS-800', new Set(['churnshield-demo']));
    const progress = await removeAll(seeder);
    expect(fake.issues.has('ITS-800')).toBe(true);
    expect(progress.status.foundNotDeleted).toEqual(['ITS-800']);
  });
});

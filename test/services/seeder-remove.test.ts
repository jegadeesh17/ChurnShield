import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryJiraJsm } from '../../src/adapters/fake/jira-jsm-fake';
import { STEP_BUDGET_MS } from '../../src/config';
import { TransientApiError } from '../../src/ports/jira-jsm';
import { DATASET, ORGANIZATION_NAMES } from '../../src/services/seeder/dataset';
import { loadLedger, saveLedger, type SeedLedger } from '../../src/services/seeder/ledger';
import { createSeeder, type SeedProgress, type SeedTarget } from '../../src/services/seeder/seeder';
import {
  SEED_ALREADY_PRESENT,
  SEED_NOTHING_TO_REMOVE,
  SEED_REMOVED,
  SEED_REMOVING,
} from '../../src/shared/messages';
import { MemoryStore } from '../../src/storage/kv';
const TARGET: SeedTarget = { serviceDeskId: '1', engineeringProjectKey: 'PLAT' };
const NOW = Date.parse('2026-12-15T10:00:00Z');
function setup(opts: { clock?: () => number } = {}) {
  const fake = new InMemoryJiraJsm({
    projects: [
      { key: 'ITS', name: 'IT Support', type: 'service_desk' as const, serviceDeskId: '1' },
      { key: 'PLAT', name: 'Platform', type: 'software' as const },
    ],
    issues: [],
  });
  const clock = opts.clock ?? (() => NOW);
  fake.now = clock;
  fake.accountId = 'acct-1';
  const store = new MemoryStore();
  let n = 0;
  const seeder = createSeeder({
    port: fake,
    store,
    clock,
    newId: () => `id-${++n}`,
    accountId: 'acct-1',
  });
  return { fake, store, seeder };
}
type Seeder = ReturnType<typeof setup>['seeder'];
async function loadAll(seeder: Seeder, maxSteps = 100): Promise<SeedProgress> {
  for (let i = 0; i < maxSteps; i++) {
    const progress = await seeder.loadStep(TARGET);
    if (progress.done) return progress;
  }
  throw new Error('load did not finish');
}
async function removeAll(seeder: Seeder, maxSteps = 100): Promise<SeedProgress> {
  for (let i = 0; i < maxSteps; i++) {
    const progress = await seeder.removeStep();
    if (progress.done) return progress;
  }
  throw new Error('removal did not finish');
}
const deletes = (fake: InMemoryJiraJsm, method: string) => fake.writeLog.filter((w) => w.method === method);
beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());
describe('seeder removeStep', () => {
  it('removes every seeded issue, link and organization and leaves unrelated data unchanged (AC-36)', async () => {
    const { fake, store, seeder } = setup();
    fake.addIssue({ key: 'ITS-500', projectKey: 'ITS', summary: 'Unrelated request', reporterAccountId: 'someone-else' });
    fake.addIssue({ key: 'PLAT-500', projectKey: 'PLAT', summary: 'Unrelated bug', reporterAccountId: 'someone-else' });
    fake.links.push({ from: 'PLAT-500', to: 'ITS-500', type: 'Relates' });
    fake.organizations.set('900', { id: '900', name: 'Existing Customer', userCount: 3 });
    await loadAll(seeder);
    expect(fake.issues.size).toBe(11);
    expect(fake.links).toHaveLength(1);
    // The seed links nothing; links the user made afterwards go with the requests.
    const recorded = (await loadLedger(store)) as SeedLedger;
    await fake.createRelatesLink(recorded.items.bug.key as string, recorded.items.U1.key as string);
    await fake.createRelatesLink(recorded.items.bug.key as string, recorded.items.U2.key as string);
    expect(fake.links).toHaveLength(3);
    const progress = await removeAll(seeder);
    expect(progress.message).toBe(SEED_REMOVED);
    expect(progress.status.state).toBe('none');
    expect(progress.status.foundNotDeleted).toBeUndefined();
    expect([...fake.issues.keys()].sort()).toEqual(['ITS-500', 'PLAT-500']);
    expect(fake.links).toEqual([{ from: 'PLAT-500', to: 'ITS-500', type: 'Relates' }]);
    expect([...fake.organizations.keys()]).toEqual(['900']);
    expect(fake.organizations.get('900')?.userCount).toBe(3);
    expect(deletes(fake, 'deleteIssue')).toHaveLength(DATASET.length);
    expect(deletes(fake, 'deleteOrganization')).toHaveLength(ORGANIZATION_NAMES.length);
    expect(fake.writeLog.filter((w) => w.method === 'deleteIssue' && ['ITS-500', 'PLAT-500'].includes(w.key as string))).toEqual([]);
    expect(await loadLedger(store)).toBeUndefined();
  });
  it('keeps the ledger until every candidate is deleted or reported, then deletes it last', async () => {
    const { fake, store, seeder } = setup();
    await loadAll(seeder);
    const ledgerPresentAtDelete: boolean[] = [];
    const deleteIssue = fake.deleteIssue.bind(fake);
    fake.deleteIssue = async (key: string) => {
      ledgerPresentAtDelete.push((await loadLedger(store)) !== undefined);
      return deleteIssue(key);
    };
    const deleteOrganization = fake.deleteOrganization.bind(fake);
    fake.deleteOrganization = async (id: string) => {
      ledgerPresentAtDelete.push((await loadLedger(store)) !== undefined);
      return deleteOrganization(id);
    };
    await removeAll(seeder);
    expect(ledgerPresentAtDelete).toHaveLength(DATASET.length + ORGANIZATION_NAMES.length);
    expect(ledgerPresentAtDelete.every(Boolean)).toBe(true);
    expect(await loadLedger(store)).toBeUndefined();
  });
  it('sets the ledger to removing, which blocks a load until removal finishes', async () => {
    let now = NOW;
    const { store, seeder } = setup({ clock: () => (now += 1_000) });
    await loadAll(seeder);
    const first = await seeder.removeStep();
    expect(first.done).toBe(false);
    expect((await loadLedger(store))?.status).toBe('removing');
    expect(first.status.state).toBe('removing');
    const load = await seeder.loadStep(TARGET);
    expect(load.done).toBe(true);
    expect(load.message).toBe(SEED_REMOVING);
  });
  it('stops starting deletes after the step budget and finishes over several steps', async () => {
    let now = NOW;
    const { fake, seeder } = setup({ clock: () => (now += 1_000) });
    await loadAll(seeder);
    const before = fake.writeLog.length;
    const first = await seeder.removeStep();
    expect(first.done).toBe(false);
    expect(fake.writeLog.length - before).toBeLessThan(STEP_BUDGET_MS / 1_000 + 2);
    const last = await removeAll(seeder);
    expect(last.status.state).toBe('none');
    expect(fake.issues.size).toBe(0);
    expect(fake.organizations.size).toBe(0);
  });
  it('deletes nothing and creates nothing when no ledger exists, and says so', async () => {
    const { fake, seeder } = setup();
    fake.addIssue({ key: 'PLAT-1', projectKey: 'PLAT', summary: 'Some bug' });
    const progress = await removeAll(seeder);
    expect(progress.message).toBe(SEED_NOTHING_TO_REMOVE);
    expect(fake.writeLog).toEqual([]);
    expect(fake.issues.size).toBe(1);
  });
  it('marks a created-but-unmarked item with the load markers before deleting it', async () => {
    const { fake, store, seeder } = setup();
    await loadAll(seeder);
    const ledger = (await loadLedger(store)) as SeedLedger;
    const key = ledger.items.U2.key as string;
    fake.labels.delete(key);
    fake.seedProperties.delete(key);
    await saveLedger(store, { ...ledger, items: { ...ledger.items, U2: { ...ledger.items.U2, state: 'created' } } });
    const progress = await removeAll(seeder);
    expect(progress.message).toBe(SEED_REMOVED);
    const marked = fake.writeLog.findIndex((w) => w.method === 'setSeedMarkers' && w.key === key && w.itemId === 'U2');
    const removed = fake.writeLog.findIndex((w) => w.method === 'deleteIssue' && w.key === key);
    expect(marked).toBeGreaterThan(-1);
    expect(removed).toBeGreaterThan(marked);
    expect(fake.issues.has(key)).toBe(false);
  });
  it('does not mark or delete a created-but-unmarked item whose reporter is not the loading admin', async () => {
    const { fake, store, seeder } = setup();
    await loadAll(seeder);
    const ledger = (await loadLedger(store)) as SeedLedger;
    const key = ledger.items.U2.key as string;
    fake.labels.delete(key);
    fake.seedProperties.delete(key);
    const issue = fake.issues.get(key);
    if (issue) issue.reporterAccountId = 'someone-else';
    await saveLedger(store, { ...ledger, items: { ...ledger.items, U2: { ...ledger.items.U2, state: 'created' } } });
    const writesBefore = fake.writeLog.length;
    const progress = await removeAll(seeder);
    expect(fake.issues.has(key)).toBe(true);
    expect(progress.status.foundNotDeleted).toEqual([key]);
    expect(fake.writeLog.slice(writesBefore).some((w) => w.method === 'setSeedMarkers' && w.key === key)).toBe(false);
  });
  it.each([1, 2, 5, 8, 9])(
    'resumes after an interruption following delete number %i without errors or foreign deletes (AC-37)',
    async (interruptAt) => {
      const { fake, seeder } = setup();
      fake.addIssue({ key: 'ITS-500', projectKey: 'ITS', summary: 'Unrelated request', reporterAccountId: 'someone-else' });
      await loadAll(seeder);
      const original = fake.deleteIssue.bind(fake);
      let calls = 0;
      fake.deleteIssue = async (key: string) => {
        await original(key);
        if (++calls === interruptAt) throw new TransientApiError();
      };
      await expect(removeAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
      fake.deleteIssue = original;
      const progress = await removeAll(seeder);
      expect(progress.message).toBe(SEED_REMOVED);
      expect([...fake.issues.keys()]).toEqual(['ITS-500']);
      expect(fake.organizations.size).toBe(0);
      expect(deletes(fake, 'deleteIssue').every((w) => w.key !== 'ITS-500')).toBe(true);
    },
  );
  it('resumes after an interruption following an organization delete', async () => {
    const { fake, seeder } = setup();
    await loadAll(seeder);
    const original = fake.deleteOrganization.bind(fake);
    let calls = 0;
    fake.deleteOrganization = async (id: string) => {
      await original(id);
      if (++calls === 2) throw new TransientApiError();
    };
    await expect(removeAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    const progress = await removeAll(seeder);
    expect(progress.message).toBe(SEED_REMOVED);
    expect(fake.organizations.size).toBe(0);
    expect(fake.issues.size).toBe(0);
  });
  it('can load again after a completed removal', async () => {
    const { fake, seeder } = setup();
    await loadAll(seeder);
    await removeAll(seeder);
    const progress = await loadAll(seeder);
    expect(progress.message).not.toBe(SEED_ALREADY_PRESENT);
    expect(fake.issues.size).toBe(DATASET.length);
  });
});

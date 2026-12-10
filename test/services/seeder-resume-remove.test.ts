import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryJiraJsm } from '../../src/adapters/fake/jira-jsm-fake';
import { ApiError, NotVisibleError, TransientApiError } from '../../src/ports/jira-jsm';
import { DATASET, ORGANIZATION_NAMES } from '../../src/services/seeder/dataset';
import { loadLedger } from '../../src/services/seeder/ledger';
import { createSeeder, orgItemId, type SeedProgress, type SeedTarget } from '../../src/services/seeder/seeder';
import { SEED_LOADED, SEED_REMOVED, SEED_REMOVED_WITH_SKIPPED } from '../../src/shared/messages';
import { MemoryStore } from '../../src/storage/kv';

const TARGET: SeedTarget = { serviceDeskId: '1', engineeringProjectKey: 'PLAT' };
const OTHER_TARGET: SeedTarget = { serviceDeskId: '2', engineeringProjectKey: 'OPS' };
const NOW = Date.parse('2026-12-15T10:00:00Z');

function setup() {
  const fake = new InMemoryJiraJsm({
    projects: [
      { key: 'ITS', name: 'IT Support', type: 'service_desk' as const, serviceDeskId: '1' },
      { key: 'SUP', name: 'Support', type: 'service_desk' as const, serviceDeskId: '2' },
      { key: 'PLAT', name: 'Platform', type: 'software' as const },
      { key: 'OPS', name: 'Operations', type: 'software' as const },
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

async function loadAll(seeder: Seeder, target: SeedTarget = TARGET, maxSteps = 100): Promise<SeedProgress> {
  for (let i = 0; i < maxSteps; i++) {
    const progress = await seeder.loadStep(target);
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

/** Wraps a create method so the item is created and the call then fails, as after a timeout. */
function failAfterCreate(fake: InMemoryJiraJsm, method: 'createOrganization' | 'createBug' | 'createRequest', onCall: number): void {
  const original = (fake[method] as (...a: unknown[]) => Promise<unknown>).bind(fake);
  let calls = 0;
  (fake as unknown as Record<string, unknown>)[method] = async (...args: unknown[]) => {
    const result = await original(...args);
    if (++calls === onCall) throw new TransientApiError();
    return result;
  };
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('resuming a partial load uses the ledger (AC-36, AC-37)', () => {
  it('continues with the ledger targets when the click picks other projects, and removal then deletes everything', async () => {
    const { fake, store, seeder } = setup();
    failAfterCreate(fake, 'createRequest', 3);
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);

    const progress = await loadAll(seeder, OTHER_TARGET);
    expect(progress.status.state).toBe('loaded');
    expect(progress.message).toBe(SEED_LOADED);
    const ledger = await loadLedger(store);
    expect(ledger?.serviceDeskId).toBe('1');
    expect(ledger?.engineeringProjectKey).toBe('PLAT');
    const projects = [...fake.issues.values()].map((i) => i.projectKey);
    expect(projects.filter((p) => p === 'SUP' || p === 'OPS')).toEqual([]);
    expect(projects.filter((p) => p === 'PLAT')).toHaveLength(1);
    expect(projects.filter((p) => p === 'ITS')).toHaveLength(13);

    const removed = await removeAll(seeder);
    expect(removed.message).toBe(SEED_REMOVED);
    expect(removed.status.foundNotDeleted).toBeUndefined();
    expect(fake.issues.size).toBe(0);
    expect(fake.organizations.size).toBe(0);
    expect(await loadLedger(store)).toBeUndefined();
  });

  it('an invalid pick is ignored while a ledger exists', async () => {
    const { fake, seeder } = setup();
    failAfterCreate(fake, 'createRequest', 2);
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    const progress = await loadAll(seeder, { serviceDeskId: 'nope', engineeringProjectKey: 'NOPE' });
    expect(progress.status.state).toBe('loaded');
    expect(fake.issues.size).toBe(14);
  });

  it('still rejects an unknown pick when no load has started', async () => {
    const { fake, store, seeder } = setup();
    const progress = await seeder.loadStep({ serviceDeskId: 'nope', engineeringProjectKey: 'PLAT' });
    expect(progress.phase).toBe('invalid');
    expect(await loadLedger(store)).toBeUndefined();
    expect(fake.writeLog).toEqual([]);
  });
});

describe('removal after an interrupted load (AC-35, AC-36, AC-37)', () => {
  it('deletes a request whose create landed but was never recorded', async () => {
    const { fake, store, seeder } = setup();
    failAfterCreate(fake, 'createRequest', 3);
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    expect((await loadLedger(store))?.items.L3?.state).toBe('creating');
    expect(fake.issues.size).toBe(1 + 3);

    const removed = await removeAll(seeder);
    expect(removed.message).toBe(SEED_REMOVED);
    expect(removed.status.foundNotDeleted).toBeUndefined();
    expect(fake.issues.size).toBe(0);
    expect(fake.organizations.size).toBe(0);
    expect(await loadLedger(store)).toBeUndefined();
  });

  it('deletes a bug whose create landed but was never recorded', async () => {
    const { fake, seeder } = setup();
    failAfterCreate(fake, 'createBug', 1);
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    const removed = await removeAll(seeder);
    expect(removed.message).toBe(SEED_REMOVED);
    expect(fake.issues.size).toBe(0);
  });

  it('deletes an organization whose create landed but was never recorded', async () => {
    const { fake, store, seeder } = setup();
    failAfterCreate(fake, 'createOrganization', 2);
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    expect(fake.organizations.size).toBe(2);

    const removed = await removeAll(seeder);
    expect(removed.message).toBe(SEED_REMOVED);
    expect(fake.organizations.size).toBe(0);
    expect(await loadLedger(store)).toBeUndefined();
  });

  it('reports an interrupted organization that has customers instead of deleting it', async () => {
    const { fake, seeder } = setup();
    failAfterCreate(fake, 'createOrganization', 1);
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    const landed = [...fake.organizations.values()][0];
    landed.userCount = 2;

    const removed = await removeAll(seeder);
    expect(removed.message).toBe(SEED_REMOVED_WITH_SKIPPED);
    expect(removed.status.foundNotDeleted).toEqual([ORGANIZATION_NAMES[0]]);
    expect(fake.organizations.has(landed.id)).toBe(true);
    expect(fake.writeLog.some((w) => w.method === 'deleteOrganization')).toBe(false);
  });

  it('reports every issue that may be an interrupted create when more than one matches, and deletes none of them', async () => {
    const { fake, store, seeder } = setup();
    failAfterCreate(fake, 'createRequest', 2);
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    const twin = DATASET.find((i) => i.id === 'L2');
    fake.addIssue({
      key: 'ITS-99',
      projectKey: 'ITS',
      summary: twin?.summary as string,
      created: new Date(NOW).toISOString(),
      reporterAccountId: 'acct-1',
    });
    const landedKey = [...fake.issues.values()].find((i) => i.key !== 'ITS-99' && i.summary === twin?.summary)?.key as string;

    const removed = await removeAll(seeder);
    expect(removed.message).toBe(SEED_REMOVED_WITH_SKIPPED);
    expect(removed.status.foundNotDeleted).toEqual(['ITS-99', landedKey].sort());
    expect(fake.issues.has('ITS-99')).toBe(true);
    expect(fake.issues.has(landedKey)).toBe(true);
    expect(await loadLedger(store)).toBeUndefined();
  });

  it('keeps the ledger when recovery fails so nothing is dropped unproven', async () => {
    const { fake, store, seeder } = setup();
    failAfterCreate(fake, 'createRequest', 3);
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    fake.failNext('findBySummary', new TransientApiError());
    await expect(seeder.removeStep()).rejects.toBeInstanceOf(TransientApiError);
    expect(await loadLedger(store)).toBeDefined();
    const removed = await removeAll(seeder);
    expect(removed.message).toBe(SEED_REMOVED);
    expect(fake.issues.size).toBe(0);
  });
});

describe('demo organizations that already exist', () => {
  it('a load reuses an existing demo organization instead of creating a duplicate', async () => {
    const { fake, store, seeder } = setup();
    const existing = await fake.createOrganization(ORGANIZATION_NAMES[0], '1');
    const progress = await loadAll(seeder);
    expect(progress.status.state).toBe('loaded');
    expect(fake.organizations.size).toBe(ORGANIZATION_NAMES.length);
    expect(fake.writeLog.filter((w) => w.method === 'createOrganization')).toHaveLength(ORGANIZATION_NAMES.length);
    const item = (await loadLedger(store))?.items[orgItemId(ORGANIZATION_NAMES[0])];
    expect(item?.orgId).toBe(existing.id);
    // The seeder did not create it, so removal leaves it and reports it.
    expect(item?.createdByUs).toBe(false);
    const removed = await removeAll(seeder);
    expect(removed.status.foundNotDeleted).toEqual([ORGANIZATION_NAMES[0]]);
    expect(fake.organizations.has(existing.id)).toBe(true);
    expect(fake.organizations.size).toBe(1);
  });

  it('the fake rejects a duplicate organization name like live JSM', async () => {
    const { fake } = setup();
    await fake.createOrganization('Acme Analytics [demo]', '1');
    await expect(fake.createOrganization('Acme Analytics [demo]', '1')).rejects.toBeInstanceOf(ApiError);
    expect(fake.organizations.size).toBe(1);
  });
});

describe('a refused or already-completed delete', () => {
  it('reports an issue whose delete is refused (403) as found, not deleted', async () => {
    const { fake, seeder } = setup();
    await loadAll(seeder);
    // Without labels the label scan cannot report it, so only the delete handling can.
    fake.labels.clear();
    fake.failNext('deleteIssue', new NotVisibleError());
    const removed = await removeAll(seeder);
    expect(removed.message).toBe(SEED_REMOVED_WITH_SKIPPED);
    expect(removed.status.foundNotDeleted).toHaveLength(1);
    expect(fake.issues.size).toBe(1);
  });

  it('treats an issue that is gone when its delete runs (404) as removed', async () => {
    const { fake, seeder } = setup();
    await loadAll(seeder);
    const original = fake.deleteIssue.bind(fake);
    let first = true;
    fake.deleteIssue = async (key) => {
      await original(key);
      if (first) {
        first = false;
        throw new NotVisibleError();
      }
    };
    const removed = await removeAll(seeder);
    expect(removed.message).toBe(SEED_REMOVED);
    expect(fake.issues.size).toBe(0);
  });

  it('reports an organization whose delete is refused (403) as found, not deleted', async () => {
    const { fake, seeder } = setup();
    await loadAll(seeder);
    fake.failNext('deleteOrganization', new NotVisibleError());
    const removed = await removeAll(seeder);
    expect(removed.message).toBe(SEED_REMOVED_WITH_SKIPPED);
    expect(removed.status.foundNotDeleted).toHaveLength(1);
    expect(fake.organizations.size).toBe(1);
  });

  it('treats an organization that is gone when its delete runs (404) as removed', async () => {
    const { fake, seeder } = setup();
    await loadAll(seeder);
    const original = fake.deleteOrganization.bind(fake);
    let first = true;
    fake.deleteOrganization = async (id) => {
      await original(id);
      if (first) {
        first = false;
        throw new NotVisibleError();
      }
    };
    const removed = await removeAll(seeder);
    expect(removed.message).toBe(SEED_REMOVED);
    expect(fake.organizations.size).toBe(0);
  });
});

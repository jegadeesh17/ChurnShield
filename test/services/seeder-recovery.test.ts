import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryJiraJsm } from '../../src/adapters/fake/jira-jsm-fake';
import { TransientApiError } from '../../src/ports/jira-jsm';
import { DATASET, ORGANIZATION_NAMES, type SeedItemSpec } from '../../src/services/seeder/dataset';
import { loadLedger } from '../../src/services/seeder/ledger';
import { createSeeder, orgItemId, type SeedProgress, type SeedTarget } from '../../src/services/seeder/seeder';
import { SEED_LOADED, SEED_LOADED_WITH_UNRESOLVED, SEED_OTHER_ADMIN } from '../../src/shared/messages';
import { MemoryStore } from '../../src/storage/kv';

const TARGET: SeedTarget = { serviceDeskId: '1', engineeringProjectKey: 'PLAT' };
const NOW = Date.parse('2026-12-15T10:00:00Z');

function setup() {
  const fake = new InMemoryJiraJsm({
    projects: [
      { key: 'ITS', name: 'IT Support', type: 'service_desk' as const, serviceDeskId: '1' },
      { key: 'PLAT', name: 'Platform', type: 'software' as const },
    ],
    issues: [],
  });
  fake.now = () => NOW;
  const store = new MemoryStore();
  let n = 0;
  const seederFor = (accountId: string) =>
    createSeeder({ port: fake, store, clock: () => NOW, newId: () => `id-${++n}`, accountId });
  return { fake, store, seeder: seederFor('acct-1'), seederFor };
}

async function loadAll(seeder: ReturnType<typeof setup>['seeder'], maxSteps = 100): Promise<SeedProgress> {
  let last: SeedProgress | undefined;
  for (let i = 0; i < maxSteps; i++) {
    last = await seeder.loadStep(TARGET);
    if (last.done) return last;
  }
  throw new Error('load did not finish');
}

/** Wraps a create method so the item is created and the call then fails, as after a timeout. */
function failAfterCreate(
  fake: InMemoryJiraJsm,
  method: 'createOrganization' | 'createBug' | 'createRequest',
  onCall: number,
): void {
  const original = (fake[method] as (...a: unknown[]) => Promise<unknown>).bind(fake);
  let calls = 0;
  (fake as unknown as Record<string, unknown>)[method] = async (...args: unknown[]) => {
    const result = await original(...args);
    if (++calls === onCall) throw new TransientApiError();
    return result;
  };
}

const countWrites = (fake: InMemoryJiraJsm, method: string) => fake.writeLog.filter((w) => w.method === method).length;
const summaries = (fake: InMemoryJiraJsm) => [...fake.issues.values()].map((i) => i.summary);

function expectNoDuplicates(fake: InMemoryJiraJsm): void {
  expect(new Set(summaries(fake)).size).toBe(fake.issues.size);
  expect(new Set(fake.links.map((l) => `${l.from}>${l.to}`)).size).toBe(fake.links.length);
  expect(new Set([...fake.organizations.values()].map((o) => o.name)).size).toBe(fake.organizations.size);
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('seeder recovery of interrupted loads', () => {
  it('adopts a creating issue when exactly one matching issue by the loading admin exists', async () => {
    const { fake, store, seeder } = setup();
    failAfterCreate(fake, 'createRequest', 3);
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    expect((await loadLedger(store))?.items.U3?.state).toBe('creating');
    const progress = await loadAll(seeder);
    expect(progress.status.state).toBe('loaded');
    expect(progress.message).toBe(SEED_LOADED);
    const ledger = await loadLedger(store);
    expect(ledger?.items.U3?.state).toBe('marked');
    expect(fake.issues.get(ledger?.items.U3?.key as string)?.summary).toBe(DATASET.find((i) => i.id === 'U3')?.summary);
    expect(countWrites(fake, 'createRequest')).toBe(8);
    expect(fake.issues.size).toBe(9);
    expect(fake.links).toHaveLength(0);
    expectNoDuplicates(fake);
  });

  it('adopts a creating bug the same way and creates no link', async () => {
    const { fake, store, seeder } = setup();
    failAfterCreate(fake, 'createBug', 1);
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    const progress = await loadAll(seeder);
    expect(progress.status.created.bug).toBe('PLAT-1');
    expect((await loadLedger(store))?.items.bug?.state).toBe('marked');
    expect(countWrites(fake, 'createBug')).toBe(1);
    expect(fake.links).toHaveLength(0);
  });

  it('makes a creating issue unresolved, reports it and creates no fresh copy when nothing matches', async () => {
    const { fake, store, seeder } = setup();
    fake.failNext('createRequest', new TransientApiError());
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    const progress = await loadAll(seeder);
    const ledger = await loadLedger(store);
    expect(ledger?.items.U1?.state).toBe('unresolved');
    expect(ledger?.items.U1?.key).toBeUndefined();
    expect(progress.done).toBe(true);
    expect(progress.message).toBe(SEED_LOADED_WITH_UNRESOLVED);
    expect(countWrites(fake, 'createRequest')).toBe(7);
    expect(fake.issues.size).toBe(8);
    expect(fake.links).toHaveLength(0);
    expect(progress.status.created.unlinked).toHaveLength(7);
    expect(fake.writeLog.some((w) => w.method === 'deleteIssue')).toBe(false);
    expectNoDuplicates(fake);
  });

  it('makes a creating issue unresolved when more than one issue matches, adopting neither', async () => {
    const { fake, store, seeder } = setup();
    failAfterCreate(fake, 'createRequest', 2);
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    const twin = DATASET.find((i) => i.id === 'U2');
    fake.addIssue({
      key: 'ITS-99',
      projectKey: 'ITS',
      summary: twin?.summary as string,
      created: new Date(NOW).toISOString(),
      reporterAccountId: fake.accountId,
    });
    const progress = await loadAll(seeder);
    const ledger = await loadLedger(store);
    expect(ledger?.items.U2?.state).toBe('unresolved');
    expect(ledger?.items.U2?.key).toBeUndefined();
    expect(progress.message).toBe(SEED_LOADED_WITH_UNRESOLVED);
    expect(fake.seedProperties.has('ITS-99')).toBe(false);
    expect(fake.links.some((l) => l.to === 'ITS-99')).toBe(false);
    expect(fake.writeLog.some((w) => w.method === 'deleteIssue')).toBe(false);
  });

  it('does not adopt a matching issue created before the interrupted attempt started', async () => {
    const { fake, store, seeder } = setup();
    fake.failNext('createRequest', new TransientApiError());
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    fake.addIssue({
      key: 'ITS-50',
      projectKey: 'ITS',
      summary: DATASET.find((i) => i.id === 'U1')?.summary as string,
      created: new Date(NOW - 5 * 60_000).toISOString(),
      reporterAccountId: fake.accountId,
    });
    await loadAll(seeder);
    expect((await loadLedger(store))?.items.U1?.state).toBe('unresolved');
    expect(fake.seedProperties.has('ITS-50')).toBe(false);
  });

  it('a different admin cannot resume a partial load: it is refused and nothing is written (AC-37)', async () => {
    const { fake, store, seeder, seederFor } = setup();
    failAfterCreate(fake, 'createRequest', 3);
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    const ledgerBefore = await loadLedger(store);
    const writesBefore = fake.writeLog.length;
    fake.accountId = 'acct-2';
    const progress = await loadAll(seederFor('acct-2'));
    expect(progress.done).toBe(true);
    expect(progress.message).toBe(SEED_OTHER_ADMIN);
    expect(await loadLedger(store)).toEqual(ledgerBefore);
    expect(ledgerBefore?.items.U3?.state).toBe('creating');
    expect(fake.callLog.filter((c) => c.startsWith('findBySummary'))).toEqual([]);
    expect(fake.writeLog).toHaveLength(writesBefore);
    expect(fake.writeLog.some((w) => w.method === 'deleteIssue')).toBe(false);
  });

  it('recovers a creating organization by name and treats it as ours when it has no customers', async () => {
    const { fake, store, seeder } = setup();
    failAfterCreate(fake, 'createOrganization', 2);
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    const progress = await loadAll(seeder);
    const ledger = await loadLedger(store);
    const second = ledger?.items[orgItemId(ORGANIZATION_NAMES[1])];
    expect(second?.state).toBe('created');
    expect(second?.createdByUs).toBe(true);
    expect(second?.orgId).toBeDefined();
    expect(fake.organizations.size).toBe(ORGANIZATION_NAMES.length);
    expect(countWrites(fake, 'createOrganization')).toBe(ORGANIZATION_NAMES.length);
    expect(progress.status.state).toBe('loaded');
    expectNoDuplicates(fake);
  });

  it('recovers a creating organization that already has customers as not created by us, and still uses it', async () => {
    const { fake, store, seeder } = setup();
    failAfterCreate(fake, 'createOrganization', 1);
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    const existing = await fake.findOrganizationByName(ORGANIZATION_NAMES[0]);
    const stored = fake.organizations.get(existing?.id as string);
    if (stored) stored.userCount = 3;
    await loadAll(seeder);
    const ledger = await loadLedger(store);
    const first = ledger?.items[orgItemId(ORGANIZATION_NAMES[0])];
    expect(first?.createdByUs).toBe(false);
    expect(first?.orgId).toBe(existing?.id);
    expect(fake.organizations.size).toBe(ORGANIZATION_NAMES.length);
  });

  it('creates a creating organization again when none with that name exists', async () => {
    const { fake, store, seeder } = setup();
    fake.failNext('createOrganization', new TransientApiError());
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    const progress = await loadAll(seeder);
    expect((await loadLedger(store))?.items[orgItemId(ORGANIZATION_NAMES[0])]?.createdByUs).toBe(true);
    expect(fake.organizations.size).toBe(ORGANIZATION_NAMES.length);
    expect(progress.status.state).toBe('loaded');
  });

  it('sets markers on a created item that was not marked before the interruption', async () => {
    const { fake, store, seeder } = setup();
    fake.failNext('setSeedMarkers', new TransientApiError());
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    expect((await loadLedger(store))?.items.bug?.state).toBe('created');
    await loadAll(seeder);
    const ledger = await loadLedger(store);
    for (const spec of DATASET) expect(ledger?.items[spec.id]?.state).toBe('marked');
    expect(fake.seedProperties.size).toBe(9);
    expect(countWrites(fake, 'setSeedMarkers')).toBe(9);
  });

  describe('AC-37: an interruption at any phase resumes without duplicates or errors', () => {
    const afterCreate = ['createOrganization', 'createBug', 'createRequest'] as const;

    for (const method of afterCreate) {
      it(`${method} fails after the item was created`, async () => {
        const { fake, seeder } = setup();
        failAfterCreate(fake, method, 1);
        await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
        const progress = await loadAll(seeder);
        expect(progress.done).toBe(true);
        expect(progress.status.state).toBe('loaded');
        expect(progress.message).toBe(SEED_LOADED);
        expect(fake.issues.size).toBe(9);
        expect(fake.organizations.size).toBe(ORGANIZATION_NAMES.length);
        expect(fake.links).toHaveLength(0);
        expectNoDuplicates(fake);
      });
    }

    for (const method of ['createOrganization', 'createBug', 'createRequest', 'setSeedMarkers']) {
      it(`${method} fails before anything is written`, async () => {
        const { fake, seeder } = setup();
        fake.failNext(method, new TransientApiError());
        await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
        const progress = await loadAll(seeder);
        expect(progress.done).toBe(true);
        expect(progress.status.state).toBe('loaded');
        expect(fake.organizations.size).toBe(ORGANIZATION_NAMES.length);
        expect(fake.issues.size).toBeLessThanOrEqual(9);
        expect(new Set(summaries(fake)).size).toBe(fake.issues.size);
        expectNoDuplicates(fake);
        expect(fake.writeLog.some((w) => w.method === 'deleteIssue')).toBe(false);
      });
    }

    it('a link call that fails after the link exists does not create a second link', async () => {
      const specs = DATASET as SeedItemSpec[];
      const original = [...specs];
      const index = specs.findIndex((spec) => spec.id === 'U1');
      specs[index] = { ...specs[index], linked: true }; // the dataset links nothing, so flag one request for the generic link phase
      try {
        const { fake, seeder } = setup();
        const createLink = fake.createRelatesLink.bind(fake);
        let calls = 0;
        fake.createRelatesLink = async (bug, request) => {
          await createLink(bug, request);
          if (++calls === 1) throw new TransientApiError();
        };
        await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
        const progress = await loadAll(seeder);
        expect(progress.status.state).toBe('loaded');
        expect(calls).toBe(1);
        expect(fake.links).toHaveLength(1);
        expectNoDuplicates(fake);
      } finally {
        original.forEach((spec, i) => {
          specs[i] = spec;
        });
      }
    });
  });
});

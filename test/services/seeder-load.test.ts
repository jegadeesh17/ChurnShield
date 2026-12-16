import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryJiraJsm } from '../../src/adapters/fake/jira-jsm-fake';
import { STEP_BUDGET_MS } from '../../src/config';
import { TransientApiError } from '../../src/ports/jira-jsm';
import { DATASET, ORGANIZATION_NAMES, type SeedItemSpec } from '../../src/services/seeder/dataset';
import { hashAccount, loadLedger, saveLedger, type SeedLedger } from '../../src/services/seeder/ledger';
import { createSeeder, orgItemId, type SeedProgress, type SeedTarget } from '../../src/services/seeder/seeder';
import { MESSAGES, NO_SERVICE_PROJECT, SEED_BUSY, SEED_REMOVING } from '../../src/shared/messages';
import { MemoryStore, SEED_LOCK_KEY } from '../../src/storage/kv';

const TARGET: SeedTarget = { serviceDeskId: '1', engineeringProjectKey: 'PLAT' };

function setup(opts: { service?: boolean; clock?: () => number } = {}) {
  const fake = new InMemoryJiraJsm({
    projects: [
      ...(opts.service === false ? [] : [{ key: 'ITS', name: 'IT Support', type: 'service_desk' as const, serviceDeskId: '1' }]),
      { key: 'PLAT', name: 'Platform', type: 'software' as const },
    ],
    issues: [],
  });
  const store = new MemoryStore();
  let n = 0;
  const seeder = createSeeder({
    port: fake,
    store,
    clock: opts.clock ?? (() => 1_000),
    newId: () => `id-${++n}`,
    accountId: 'acct-1',
  });
  return { fake, store, seeder };
}

async function loadAll(seeder: ReturnType<typeof setup>['seeder'], maxSteps = 100): Promise<SeedProgress> {
  let last: SeedProgress | undefined;
  for (let i = 0; i < maxSteps; i++) {
    last = await seeder.loadStep(TARGET);
    if (last.done) return last;
  }
  throw new Error('load did not finish');
}

const countWrites = (fake: InMemoryJiraJsm, method: string) => fake.writeLog.filter((w) => w.method === method).length;

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('seeder loadStep', () => {
  it('AC-34: repeated steps create 1 bug, 8 requests and the demo organizations, link nothing, and list their keys', async () => {
    const { fake, seeder } = setup();
    const progress = await loadAll(seeder);

    expect(progress.done).toBe(true);
    expect(progress.status.state).toBe('loaded');
    expect(countWrites(fake, 'createBug')).toBe(1);
    expect(countWrites(fake, 'createRequest')).toBe(8);
    expect(countWrites(fake, 'createOrganization')).toBe(ORGANIZATION_NAMES.length);
    expect(countWrites(fake, 'createRelatesLink')).toBe(0);

    expect(progress.status.created.bug).toBe('PLAT-1');
    expect(progress.status.created.linked).toEqual([]);
    expect(progress.status.created.unlinked).toHaveLength(8);
    expect(progress.status.created.organizations.sort()).toEqual([...ORGANIZATION_NAMES].sort());
    expect(fake.links).toEqual([]);
  });

  it('runs the phases in order: organizations, bug, requests, markers', async () => {
    const { fake, seeder } = setup();
    await loadAll(seeder);
    const order = fake.writeLog.map((w) => w.method);
    const firstOf = (m: string) => order.indexOf(m);
    const lastOf = (m: string) => order.lastIndexOf(m);
    expect(lastOf('createOrganization')).toBeLessThan(firstOf('createBug'));
    expect(firstOf('createBug')).toBeLessThan(firstOf('createRequest'));
    expect(lastOf('createRequest')).toBeLessThan(firstOf('setSeedMarkers'));
    expect(firstOf('createRelatesLink')).toBe(-1);
  });

  it('sets labels, the seed property and the organization on every created issue', async () => {
    const { fake, store, seeder } = setup();
    await loadAll(seeder);
    const ledger = await loadLedger(store);
    expect(ledger?.status).toBe('loaded');
    for (const spec of DATASET) {
      const key = ledger?.items[spec.id]?.key as string;
      expect(ledger?.items[spec.id]?.state).toBe('marked');
      expect(fake.labels.get(key)).toEqual(new Set(['churnshield-demo', `churnshield-demo-${spec.id}`]));
      expect(fake.seedProperties.get(key)).toEqual({ seedId: ledger?.seedId, itemId: spec.id });
      const orgs = fake.issues.get(key)?.organizations.map((o) => o.name) ?? [];
      expect(orgs).toEqual(spec.organization ? [spec.organization] : []);
    }
    expect(ledger?.loadedByHash).toBe(hashAccount(ledger?.seedId as string, 'acct-1'));
    expect(ledger?.serviceProjectKey).toBe('ITS');
    expect(ledger?.engineeringProjectKey).toBe('PLAT');
  });

  it('creates the bug with the lowest-ranked priority the site offers', async () => {
    const { fake, seeder } = setup();
    await loadAll(seeder);
    expect(fake.issues.get('PLAT-1')?.priorityName).toBe('Low');
  });

  it('records an item as creating before the create call and created with its key after, saving each time', async () => {
    const { fake, store, seeder } = setup();
    const seen: string[] = [];
    const original = fake.createRequest.bind(fake);
    fake.createRequest = async (input) => {
      const ledger = await loadLedger(store);
      const spec = DATASET.find((i) => i.summary === input.summary);
      seen.push(spec && ledger?.items[spec.id]?.state === 'creating' ? spec.id : 'none');
      return original(input);
    };
    await loadAll(seeder);
    expect([...seen].sort()).toEqual(DATASET.filter((i) => i.kind === 'request').map((i) => i.id).sort());
  });

  it('keeps finished items in the ledger and releases the lock when a create fails midway', async () => {
    const { fake, store, seeder } = setup();
    const original = fake.createRequest.bind(fake);
    let calls = 0;
    fake.createRequest = async (input) => {
      if (++calls === 3) throw new TransientApiError();
      return original(input);
    };
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    const ledger = await loadLedger(store);
    expect(ledger?.status).toBe('loading');
    expect(ledger?.items.U1?.state).toBe('created');
    expect(ledger?.items.U2?.state).toBe('created');
    expect(ledger?.items.U3?.state).toBe('creating');
    expect(await store.get(SEED_LOCK_KEY)).toBeUndefined();
  });

  it('resumes after a failed marker call without creating duplicates', async () => {
    const { fake, seeder } = setup();
    fake.failNext('setSeedMarkers', new TransientApiError());
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    const progress = await loadAll(seeder);
    expect(progress.status.state).toBe('loaded');
    expect(countWrites(fake, 'createBug')).toBe(1);
    expect(countWrites(fake, 'createRequest')).toBe(8);
    expect(countWrites(fake, 'createOrganization')).toBe(4);
    expect(countWrites(fake, 'createRelatesLink')).toBe(0);
    expect(fake.issues.size).toBe(9);
  });

  it('the generic link phase links a flagged request only when the bug does not already link it', async () => {
    const specs = DATASET as SeedItemSpec[];
    const original = [...specs];
    ['U1', 'U2', 'U3'].forEach((id) => {
      const index = specs.findIndex((spec) => spec.id === id);
      specs[index] = { ...specs[index], linked: true };
    });
    try {
      const { fake, seeder } = setup();
      const create = fake.createRelatesLink.bind(fake);
      let calls = 0;
      fake.createRelatesLink = async (bug, request) => {
        await create(bug, request);
        if (++calls === 1) throw new TransientApiError(); // the link exists but the ledger never heard of it
      };
      await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
      await loadAll(seeder);
      expect(calls).toBe(3);
      expect(fake.links).toHaveLength(3);
      expect(new Set(fake.links.map((l) => l.to)).size).toBe(3);
    } finally {
      original.forEach((spec, index) => {
        specs[index] = spec;
      });
    }
  });

  it('stops starting new operations after the step budget and finishes over several steps', async () => {
    let now = 0;
    const { fake, seeder } = setup({ clock: () => (now += 1_000) });
    const first = await seeder.loadStep(TARGET);
    expect(first.done).toBe(false);
    expect(first.status.state).toBe('partial');
    const writesInFirst = fake.writeLog.length;
    expect(writesInFirst).toBeGreaterThan(0);
    expect(writesInFirst).toBeLessThan(STEP_BUDGET_MS / 1_000 + 2);

    const final = await loadAll(seeder);
    expect(final.status.state).toBe('loaded');
    expect(countWrites(fake, 'createRequest')).toBe(8);
    expect(countWrites(fake, 'createRelatesLink')).toBe(0);
  });

  it('releases the lock at the end of every step', async () => {
    let now = 0;
    const { store, seeder } = setup({ clock: () => (now += 1_000) });
    const first = await seeder.loadStep(TARGET);
    expect(first.done).toBe(false);
    expect(await store.get(SEED_LOCK_KEY)).toBeUndefined();
    await loadAll(seeder);
    expect(await store.get(SEED_LOCK_KEY)).toBeUndefined();
  });

  it('AC-35: reports that demo data is already present and writes nothing', async () => {
    const { fake, seeder } = setup();
    await loadAll(seeder);
    const writes = fake.writeLog.length;
    const keys = [...fake.issues.keys()];
    const again = await seeder.loadStep(TARGET);
    expect(again.done).toBe(true);
    expect(again.message).toContain('Demo data is already present');
    expect(fake.writeLog).toHaveLength(writes);
    expect([...fake.issues.keys()]).toEqual(keys);
  });

  it('returns a fixed busy message and writes nothing while another run holds the lock', async () => {
    const { fake, store, seeder } = setup();
    await store.set(SEED_LOCK_KEY, { token: 'someone-else', expiresAtMs: 1_000 + 30_000 });
    const progress = await seeder.loadStep(TARGET);
    expect(progress.message).toBe(SEED_BUSY);
    expect(progress.done).toBe(true);
    expect(fake.writeLog).toEqual([]);
    expect(await loadLedger(store)).toBeUndefined();
    expect(await store.get(SEED_LOCK_KEY)).toEqual({ token: 'someone-else', expiresAtMs: 31_000 });
  });

  it('takes over an expired lock', async () => {
    const { store, seeder } = setup();
    await store.set(SEED_LOCK_KEY, { token: 'stale', expiresAtMs: 500 });
    const progress = await loadAll(seeder);
    expect(progress.status.state).toBe('loaded');
  });

  it('refuses to load while a removal is in progress', async () => {
    const { fake, store, seeder } = setup();
    const ledger: SeedLedger = {
      version: 1, seedId: 's', status: 'removing', loadedByHash: 'h', serviceDeskId: '1',
      serviceProjectKey: 'ITS', engineeringProjectKey: 'PLAT', items: {}, updatedAtMs: 1,
    };
    await saveLedger(store, ledger);
    const progress = await seeder.loadStep(TARGET);
    expect(progress.message).toBe(SEED_REMOVING);
    expect(fake.writeLog).toEqual([]);
  });

  it('rejects a service desk or project that is not in the offered lists, and writes nothing', async () => {
    const { fake, store, seeder } = setup();
    const badDesk = await seeder.loadStep({ serviceDeskId: '999', engineeringProjectKey: 'PLAT' });
    const badProject = await seeder.loadStep({ serviceDeskId: '1', engineeringProjectKey: 'ITS' });
    for (const p of [badDesk, badProject]) {
      expect(p.done).toBe(true);
      expect(p.message).toBe(MESSAGES['invalid-input']);
    }
    expect(fake.writeLog).toEqual([]);
    expect(await loadLedger(store)).toBeUndefined();
  });

  it('AC-39: creates nothing and explains the missing service project', async () => {
    const { fake, store, seeder } = setup({ service: false });
    const progress = await seeder.loadStep(TARGET);
    expect(progress.done).toBe(true);
    expect(progress.message).toBe(NO_SERVICE_PROJECT);
    expect(fake.writeLog).toEqual([]);
    expect(await loadLedger(store)).toBeUndefined();
  });

  it('logs each completed phase with count and duration only', async () => {
    const { seeder } = setup();
    await loadAll(seeder);
    const events = log.mock.calls.map((c) => JSON.parse(String(c[0])) as Record<string, unknown>);
    const phases = events.filter((e) => e.event === 'seed.phase.done');
    expect(phases.map((e) => e.count)).toEqual([4, 1, 8, 9]);
    for (const e of phases) expect(Object.keys(e).sort()).toEqual(['count', 'durationMs', 'event']);
    expect(JSON.stringify(events)).not.toMatch(/Acme|Globex|SSO|PLAT-|ITS-/);
  });

  it('keeps organization names out of the ledger values other than the item id', async () => {
    const { store, seeder } = setup();
    await loadAll(seeder);
    const ledger = await loadLedger(store);
    for (const name of ORGANIZATION_NAMES) expect(ledger?.items[orgItemId(name)]?.createdByUs).toBe(true);
    expect(JSON.stringify(ledger)).not.toMatch(/redirect|sign-in|@/i);
  });
});

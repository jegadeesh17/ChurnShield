import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryJiraJsm } from '../../src/adapters/fake/jira-jsm-fake';
import { TransientApiError } from '../../src/ports/jira-jsm';
import { DATASET, type SeedItemSpec } from '../../src/services/seeder/dataset';
import { loadLedger } from '../../src/services/seeder/ledger';
import { createSeeder, type SeedProgress, type SeedTarget } from '../../src/services/seeder/seeder';
import { SEED_LOADED, SEED_LOADED_WITH_UNRESOLVED } from '../../src/shared/messages';
import { MemoryStore, SEED_LOCK_KEY, type KeyValueStore } from '../../src/storage/kv';

const TARGET: SeedTarget = { serviceDeskId: '1', engineeringProjectKey: 'PLAT' };
const NOW = Date.parse('2026-12-15T10:00:00Z');
const tick = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function setup(store: KeyValueStore = new MemoryStore()) {
  const fake = new InMemoryJiraJsm({
    projects: [
      { key: 'ITS', name: 'IT Support', type: 'service_desk' as const, serviceDeskId: '1' },
      { key: 'PLAT', name: 'Platform', type: 'software' as const },
    ],
    issues: [],
  });
  fake.now = () => NOW;
  let n = 0;
  const seeder = createSeeder({ port: fake, store, clock: () => NOW, newId: () => `id-${++n}`, accountId: 'acct-1' });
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

type Method = 'createRequest' | 'setSeedMarkers' | 'createRelatesLink';

/** Delays a port method and records how many calls overlap. */
function trackInFlight(fake: InMemoryJiraJsm, method: Method, delayMs = 5): { peak: () => number } {
  const original = (fake[method] as (...a: unknown[]) => Promise<unknown>).bind(fake);
  let inFlight = 0;
  let peak = 0;
  (fake as unknown as Record<string, unknown>)[method] = async (...args: unknown[]) => {
    peak = Math.max(peak, ++inFlight);
    try {
      await tick(delayMs);
      return await original(...args);
    } finally {
      inFlight--;
    }
  };
  return { peak: () => peak };
}

/** Delays createRequest; call numbers in `failAfter` create the item and then fail, `failBefore` fail without creating. */
function interruptRequests(fake: InMemoryJiraJsm, failAfter: number[], failBefore: number[] = []): void {
  const original = fake.createRequest.bind(fake);
  let calls = 0;
  fake.createRequest = async (input) => {
    const call = ++calls;
    await tick(5);
    if (failBefore.includes(call)) throw new TransientApiError();
    const created = await original(input);
    if (failAfter.includes(call)) throw new TransientApiError();
    return created;
  };
}

const countWrites = (fake: InMemoryJiraJsm, method: string) => fake.writeLog.filter((w) => w.method === method).length;

function expectNoDuplicates(fake: InMemoryJiraJsm): void {
  const summaries = [...fake.issues.values()].map((i) => i.summary);
  expect(new Set(summaries).size).toBe(fake.issues.size);
  expect(new Set(fake.links.map((l) => `${l.from}>${l.to}`)).size).toBe(fake.links.length);
  expect(new Set([...fake.organizations.values()].map((o) => o.name)).size).toBe(fake.organizations.size);
}

/**
 * The demo dataset links nothing, so the generic link phase is exercised by flagging some requests as linked for the
 * duration of `run`. The dataset array is restored afterwards, even when `run` throws.
 */
async function withLinkedRequests(ids: string[], run: () => Promise<void>): Promise<void> {
  const specs = DATASET as SeedItemSpec[];
  const original = specs.map((spec) => spec);
  ids.forEach((id) => {
    const index = specs.findIndex((spec) => spec.id === id);
    if (index < 0) throw new Error(`no dataset item ${id}`);
    specs[index] = { ...specs[index], linked: true };
  });
  try {
    await run();
  } finally {
    original.forEach((spec, index) => {
      specs[index] = spec;
    });
  }
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('seeder concurrency', () => {
  it('AC-34: creates and marks with at most three calls in flight at once and links nothing', async () => {
    const { fake, seeder } = setup();
    const requests = trackInFlight(fake, 'createRequest');
    const markers = trackInFlight(fake, 'setSeedMarkers');
    const links = trackInFlight(fake, 'createRelatesLink');
    const progress = await loadAll(seeder);
    expect(progress.status.state).toBe('loaded');
    for (const tracked of [requests, markers]) {
      expect(tracked.peak()).toBeGreaterThan(1);
      expect(tracked.peak()).toBeLessThanOrEqual(3);
    }
    expect(links.peak()).toBe(0);
    expect(countWrites(fake, 'createRequest')).toBe(8);
    expect(countWrites(fake, 'setSeedMarkers')).toBe(9);
    expect(countWrites(fake, 'createRelatesLink')).toBe(0);
    expectNoDuplicates(fake);
  });

  it('the generic link phase still links flagged requests with at most three calls in flight', async () => {
    await withLinkedRequests(['U1', 'U2', 'U3', 'U4'], async () => {
      const { fake, seeder } = setup();
      const links = trackInFlight(fake, 'createRelatesLink');
      const progress = await loadAll(seeder);
      expect(progress.status.state).toBe('loaded');
      expect(links.peak()).toBeGreaterThan(1);
      expect(links.peak()).toBeLessThanOrEqual(3);
      expect(fake.links).toHaveLength(4);
      expectNoDuplicates(fake);
    });
  });

  it('records every concurrent item as creating before its create call returns', async () => {
    const { fake, store, seeder } = setup();
    const original = fake.createRequest.bind(fake);
    const missing: string[] = [];
    fake.createRequest = async (input) => {
      await tick(5);
      const ledger = await loadLedger(store);
      const spec = DATASET.find((i) => i.summary === input.summary);
      if (!spec || !ledger?.items[spec.id]) missing.push(input.summary);
      return original(input);
    };
    await loadAll(seeder);
    expect(missing).toEqual([]);
  });

  it('loses no ledger update when store writes finish out of order', async () => {
    const inner = new MemoryStore();
    let writes = 0;
    const slowStore: KeyValueStore = {
      get: (key) => inner.get(key),
      delete: (key) => inner.delete(key),
      set: async (key, value) => {
        // Every fourth write is slow, so an older snapshot would land after newer ones if writes were not ordered.
        if (++writes % 4 === 0) await tick(15);
        return inner.set(key, value);
      },
    };
    const { fake, seeder } = setup(slowStore);
    trackInFlight(fake, 'createRequest');
    trackInFlight(fake, 'setSeedMarkers');
    const progress = await loadAll(seeder);
    const ledger = await loadLedger(inner);
    expect(progress.status.state).toBe('loaded');
    expect(ledger?.status).toBe('loaded');
    for (const spec of DATASET) expect(ledger?.items[spec.id]?.state).toBe('marked');
    expect(Object.values(ledger?.items ?? {}).filter((i) => i.kind === 'link')).toEqual([]);
    expect(ledger?.observedSla).toBeDefined();
  });

  it('AC-37: a create that fails after the item exists leaves only that item creating, and resuming adopts it', async () => {
    const { fake, store, seeder } = setup();
    interruptRequests(fake, [2]);
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    const ledger = await loadLedger(store);
    const creating = Object.entries(ledger?.items ?? {}).filter(([, v]) => v.state === 'creating').map(([id]) => id);
    expect(creating).toEqual(['U2']);
    for (const [, item] of Object.entries(ledger?.items ?? {})) {
      if (item.kind === 'issue' && item.state !== 'creating') expect(item.key).toBeDefined();
    }
    expect(await store.get(SEED_LOCK_KEY)).toBeUndefined();

    const progress = await loadAll(seeder);
    expect(progress.message).toBe(SEED_LOADED);
    expect(progress.status.state).toBe('loaded');
    expect(countWrites(fake, 'createRequest')).toBe(8);
    expect(fake.issues.size).toBe(9);
    expect(fake.links).toHaveLength(0);
    expectNoDuplicates(fake);
  });

  it('AC-37: two interrupted creates at once are settled separately and never duplicated', async () => {
    const { fake, store, seeder } = setup();
    interruptRequests(fake, [1], [3]);
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    const progress = await loadAll(seeder);
    const ledger = await loadLedger(store);
    expect(ledger?.items.U1?.state).toBe('marked');
    expect(ledger?.items.U3?.state).toBe('unresolved');
    expect(ledger?.items.U3?.key).toBeUndefined();
    expect(progress.message).toBe(SEED_LOADED_WITH_UNRESOLVED);
    expect(countWrites(fake, 'createRequest')).toBe(7);
    expect(fake.issues.size).toBe(8);
    expect(fake.links).toHaveLength(0);
    expect(fake.writeLog.some((w) => w.method === 'deleteIssue')).toBe(false);
    expectNoDuplicates(fake);
  });

  it('AC-37: a failed marker call among concurrent ones leaves the others marked and resumes cleanly', async () => {
    const { fake, store, seeder } = setup();
    const original = fake.setSeedMarkers.bind(fake);
    let calls = 0;
    fake.setSeedMarkers = async (key, markers) => {
      await tick(5);
      if (++calls === 2) throw new TransientApiError();
      return original(key, markers);
    };
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    const states = Object.values((await loadLedger(store))?.items ?? {}).map((i) => i.state);
    expect(states).toContain('created');
    expect(states).toContain('marked');
    const progress = await loadAll(seeder);
    expect(progress.status.state).toBe('loaded');
    expect(fake.seedProperties.size).toBe(9);
    expect(fake.links).toHaveLength(0);
    expectNoDuplicates(fake);
  });

  it('AC-37: a link that lands but fails among concurrent links is not created twice', async () => {
    await withLinkedRequests(['U1', 'U2', 'U3', 'U4'], async () => {
      const { fake, seeder } = setup();
      const original = fake.createRelatesLink.bind(fake);
      let calls = 0;
      fake.createRelatesLink = async (bug, request) => {
        await tick(5);
        await original(bug, request);
        if (++calls === 2) throw new TransientApiError();
      };
      await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
      const progress = await loadAll(seeder);
      expect(progress.status.state).toBe('loaded');
      expect(fake.links).toHaveLength(4);
      expectNoDuplicates(fake);
    });
  });
});

import { NEEDS_AUTHENTICATION_ERR } from '@forge/api/out/api/errors';
import { describe, expect, it } from 'vitest';
import { InMemoryJiraJsm } from '../../src/adapters/fake/jira-jsm-fake';
import { ELIGIBILITY_CACHE_MS, PROBE_CONCURRENCY, STEP_BUDGET_MS } from '../../src/config';
import { TransientApiError } from '../../src/ports/jira-jsm';
import { hashAccount, loadLedger, saveLedger } from '../../src/services/seeder/ledger';
import { createSeeder, type SeedProgress, type SeedTarget } from '../../src/services/seeder/seeder';
import { NO_ENGINEERING_PROJECT, NO_REQUEST_TYPE, NO_SERVICE_PROJECT } from '../../src/shared/messages';
import { DESK_ELIGIBILITY_CACHE_KEY, MemoryStore, type KeyValueStore } from '../../src/storage/kv';

const START = Date.parse('2026-12-15T10:00:00Z');
const DESK_COUNT = 25;
const REQUEST_TYPES_PER_DESK = 50;
/** What listing one desk's request types costs on the fake clock: one call per request type. */
const PROBE_COST_MS = REQUEST_TYPES_PER_DESK * 20;
const CHOSEN: SeedTarget = { serviceDeskId: '7', engineeringProjectKey: 'PLAT' };

interface Setup {
  fake: InMemoryJiraJsm;
  store: MemoryStore;
  seeder: ReturnType<typeof createSeeder>;
  clock: { now: number };
  probed: () => string[];
}

function setup(opts: { desks?: number; software?: boolean } = {}): Setup {
  const desks = opts.desks ?? DESK_COUNT;
  const fake = new InMemoryJiraJsm({
    projects: [
      ...Array.from({ length: desks }, (_, i) => ({
        key: `D${i + 1}`,
        name: `Desk ${i + 1}`,
        type: 'service_desk' as const,
        serviceDeskId: String(i + 1),
      })),
      ...(opts.software === false ? [] : [{ key: 'PLAT', name: 'Platform', type: 'software' as const }]),
    ],
    issues: [],
  });
  const clock = { now: START };
  fake.now = () => clock.now;
  fake.accountId = 'acct-1';
  // Reading a desk's request types costs REQUEST_TYPES_PER_DESK calls; advance the fake clock accordingly.
  const original = fake.findRequestType.bind(fake);
  fake.findRequestType = async (id: string) => {
    clock.now += PROBE_COST_MS;
    return original(id);
  };
  const store = new MemoryStore();
  let n = 0;
  const seeder = createSeeder({ port: fake, store, clock: () => clock.now, newId: () => `id-${++n}`, accountId: 'acct-1' });
  const probed = (): string[] => fake.callLog.filter((c) => c.startsWith('findRequestType:')).map((c) => c.split(':')[1]);
  return { fake, store, seeder, clock, probed };
}

async function runToEnd(
  step: () => Promise<SeedProgress>,
  clock: { now: number },
): Promise<{ last: SeedProgress; longestStepMs: number; steps: number }> {
  let longestStepMs = 0;
  for (let steps = 1; steps <= 100; steps++) {
    const before = clock.now;
    const last = await step();
    longestStepMs = Math.max(longestStepMs, clock.now - before);
    if (last.done) return { last, longestStepMs, steps };
  }
  throw new Error('step loop did not finish');
}

const savedEntry = async (store: KeyValueStore) => store.get<{ desks: Record<string, unknown> }>(DESK_ELIGIBILITY_CACHE_KEY);

describe('AC-77: load and remove steps check only the chosen or recorded desk', () => {
  it('a load step probes only the chosen desk among 25 and finishes inside the step budget', async () => {
    const { seeder, probed, clock } = setup();
    expect(DESK_COUNT * PROBE_COST_MS).toBeGreaterThan(STEP_BUDGET_MS); // probing every desk would not fit
    const { last, longestStepMs } = await runToEnd(() => seeder.loadStep(CHOSEN), clock);
    expect(last.outcome).toBe('success');
    expect(last.phase).toBe('done');
    expect(new Set(probed())).toEqual(new Set(['7']));
    expect(longestStepMs).toBeLessThan(STEP_BUDGET_MS);
  });

  it('a single load step makes at most two probes, both for the chosen desk', async () => {
    const { seeder, probed } = setup();
    await seeder.loadStep(CHOSEN);
    expect(probed().length).toBeLessThanOrEqual(2);
    expect(probed().every((id) => id === '7')).toBe(true);
  });

  it('later load steps use the recorded desk and ignore a different pick', async () => {
    const { seeder, probed, store } = setup();
    await saveLedger(store, {
      version: 1,
      seedId: 'seed-1',
      status: 'loading',
      loadedByHash: hashAccount('seed-1', 'acct-1'),
      serviceDeskId: '7',
      serviceProjectKey: 'D7',
      engineeringProjectKey: 'PLAT',
      items: {},
      updatedAtMs: START,
    });
    const progress = await seeder.loadStep({ serviceDeskId: '19', engineeringProjectKey: 'PLAT' });
    expect(progress.status.target?.serviceProjectKey).toBe('D7');
    expect(probed().length).toBeGreaterThan(0);
    expect(probed().every((id) => id === '7')).toBe(true);
    expect((await loadLedger(store))?.serviceDeskId).toBe('7');
  });

  it('the load step checks the chosen desk itself even when the saved result says eligible', async () => {
    const { seeder, fake, store, clock } = setup();
    await seeder.status(); // saves every desk as eligible
    expect((await savedEntry(store))?.desks['7']).toEqual({ eligible: true, savedAtMs: expect.any(Number) });
    clock.now += 1_000; // still fresh
    fake.desksWithoutRequestType.add('7');
    const progress = await seeder.loadStep(CHOSEN);
    expect(progress.phase).toBe('blocked');
    expect(progress.message).toBe(NO_REQUEST_TYPE);
    expect(progress.outcome).toBe('refused');
    expect(fake.writeLog).toEqual([]);
    expect(await loadLedger(store)).toBeUndefined();
  });

  it('a load step on a chosen desk without a request type is blocked and writes nothing', async () => {
    const { seeder, fake } = setup({ desks: 1 });
    fake.desksWithoutRequestType.add('1');
    const progress = await seeder.loadStep({ serviceDeskId: '1', engineeringProjectKey: 'PLAT' });
    expect(progress.phase).toBe('blocked');
    expect(progress.message).toBe(NO_REQUEST_TYPE);
    expect(progress.outcome).toBe('refused');
    expect(fake.writeLog).toEqual([]);
  });

  it('a load step with an unknown desk or no pick probes nothing and is refused as invalid', async () => {
    const { seeder, fake, probed } = setup();
    const unknown = await seeder.loadStep({ serviceDeskId: 'nope', engineeringProjectKey: 'PLAT' });
    expect(unknown.phase).toBe('invalid');
    const none = await seeder.loadStep();
    expect(none.phase).toBe('invalid');
    expect(probed()).toEqual([]);
    expect(fake.writeLog).toEqual([]);
  });

  it('a remove step probes only the recorded desk, and none at all when status was just read', async () => {
    const cold = setup();
    await runToEnd(() => cold.seeder.loadStep(CHOSEN), cold.clock);
    cold.fake.callLog.length = 0;
    const coldRun = await runToEnd(() => cold.seeder.removeStep(), cold.clock);
    expect(coldRun.last.outcome).toBe('success');
    expect(coldRun.longestStepMs).toBeLessThan(STEP_BUDGET_MS);
    expect(new Set(cold.probed()).size).toBeLessThanOrEqual(1);
    expect(cold.probed().every((id) => id === '7')).toBe(true);

    const warm = setup();
    await runToEnd(() => warm.seeder.loadStep(CHOSEN), warm.clock);
    await warm.seeder.status();
    warm.fake.callLog.length = 0;
    const warmRun = await runToEnd(() => warm.seeder.removeStep(), warm.clock);
    expect(warmRun.last.outcome).toBe('success');
    expect(warm.probed()).toEqual([]);
  });

  it('a remove step with nothing recorded probes no desk', async () => {
    const { seeder, probed } = setup();
    const progress = await seeder.removeStep();
    expect(progress.phase).toBe('done');
    expect(probed()).toEqual([]);
  });

  it('a remove step lists desks from saved results without probing them', async () => {
    const { seeder, clock, probed, fake } = setup({ desks: 5 });
    await seeder.status();
    fake.callLog.length = 0;
    const progress = await seeder.removeStep();
    expect(progress.status.serviceDesks.map((x) => x.id)).toEqual(['1', '2', '3', '4', '5']);
    expect(probed()).toEqual([]);
    expect(clock.now).toBeGreaterThan(START);
  });

  it('a remove step still works when the recorded desk lost its request type', async () => {
    const { seeder, fake, store, clock } = setup({ desks: 3 });
    await runToEnd(() => seeder.loadStep({ serviceDeskId: '2', engineeringProjectKey: 'PLAT' }), clock);
    fake.desksWithoutRequestType.add('2');
    const { last } = await runToEnd(() => seeder.removeStep(), clock);
    expect(last.outcome).toBe('success');
    expect(await loadLedger(store)).toBeUndefined();
    expect(fake.issues.size).toBe(0);
  });

  it('a step with a transient probe failure propagates it and writes nothing', async () => {
    const { seeder, fake } = setup();
    fake.failNext('findRequestType', new TransientApiError());
    await expect(seeder.loadStep(CHOSEN)).rejects.toBeInstanceOf(TransientApiError);
    expect(fake.writeLog).toEqual([]);
  });

  it('the consent error from a probe reaches the caller unchanged', async () => {
    const { seeder, fake } = setup();
    const consent = new Error('consent');
    consent.name = NEEDS_AUTHENTICATION_ERR;
    fake.failNext('findRequestType', consent);
    await expect(seeder.loadStep(CHOSEN)).rejects.toBe(consent);
    const second = setup();
    second.fake.failNext('findRequestType', consent);
    await expect(second.seeder.status()).rejects.toBe(consent);
  });
});

describe('blocked reasons stay correct', () => {
  it('no service project: status and a load step both say so', async () => {
    const { seeder, probed } = setup({ desks: 0 });
    expect((await seeder.status()).blockedReason).toBe(NO_SERVICE_PROJECT);
    const progress = await seeder.loadStep(CHOSEN);
    expect(progress.phase).toBe('blocked');
    expect(progress.message).toBe(NO_SERVICE_PROJECT);
    expect(probed()).toEqual([]);
  });

  it('no request type on any desk: status says so, and the chosen desk blocks a load step', async () => {
    const { seeder, fake } = setup({ desks: 3 });
    for (const id of ['1', '2', '3']) fake.desksWithoutRequestType.add(id);
    const status = await seeder.status();
    expect(status.blockedReason).toBe(NO_REQUEST_TYPE);
    expect(status.serviceDesks).toEqual([]);
    const progress = await seeder.loadStep({ serviceDeskId: '2', engineeringProjectKey: 'PLAT' });
    expect(progress.message).toBe(NO_REQUEST_TYPE);
  });

  it('no engineering project: status and a load step both say so', async () => {
    const { seeder } = setup({ desks: 2, software: false });
    expect((await seeder.status()).blockedReason).toBe(NO_ENGINEERING_PROJECT);
    const progress = await seeder.loadStep({ serviceDeskId: '1', engineeringProjectKey: 'PLAT' });
    expect(progress.phase).toBe('blocked');
    expect(progress.message).toBe(NO_ENGINEERING_PROJECT);
  });

  it('a step whose pick is unknown does not claim the site has no request type', async () => {
    const { seeder } = setup({ desks: 2 });
    const progress = await seeder.loadStep({ serviceDeskId: 'nope', engineeringProjectKey: 'PLAT' });
    expect(progress.status.blockedReason).toBeUndefined();
  });

  it('JSM missing reads no desk and no cache', async () => {
    const { seeder, fake, store } = setup({ desks: 2 });
    fake.jsmAvailable = false;
    await seeder.status();
    await seeder.loadStep(CHOSEN);
    expect(fake.callLog.every((c) => c === 'getJsmStatus')).toBe(true);
    expect(await savedEntry(store)).toBeUndefined();
  });
});

describe('AC-78: status probes three at a time and caches for ten minutes', () => {
  function trackInFlight(fake: InMemoryJiraJsm): { peak: () => number } {
    const original = fake.findRequestType.bind(fake);
    let inFlight = 0;
    let peak = 0;
    fake.findRequestType = async (id: string) => {
      peak = Math.max(peak, ++inFlight);
      try {
        await new Promise((resolve) => setTimeout(resolve, 2));
        return await original(id);
      } finally {
        inFlight--;
      }
    };
    return { peak: () => peak };
  }

  it('probes all desks with at most PROBE_CONCURRENCY in flight', async () => {
    const { seeder, fake, probed } = setup();
    const tracker = trackInFlight(fake);
    const status = await seeder.status();
    expect(PROBE_CONCURRENCY).toBe(3);
    expect(tracker.peak()).toBe(3);
    expect(probed()).toHaveLength(DESK_COUNT);
    expect(status.serviceDesks).toHaveLength(DESK_COUNT);
  });

  it('stores one entry per desk with only an id, a flag and a time, written once per call', async () => {
    const { seeder, store, clock } = setup({ desks: 4 });
    let writes = 0;
    const set = store.set.bind(store);
    store.set = async (key, value) => {
      if (key === DESK_ELIGIBILITY_CACHE_KEY) writes++;
      return set(key, value);
    };
    const savedAt = clock.now;
    await seeder.status();
    expect(writes).toBe(1);
    const saved = await savedEntry(store);
    expect(Object.keys(saved ?? {})).toEqual(['desks']);
    expect(Object.keys(saved?.desks ?? {}).sort()).toEqual(['1', '2', '3', '4']);
    for (const entry of Object.values(saved?.desks ?? {})) {
      expect(Object.keys(entry as object).sort()).toEqual(['eligible', 'savedAtMs']);
      expect((entry as { eligible: boolean }).eligible).toBe(true);
      expect((entry as { savedAtMs: number }).savedAtMs).toBeGreaterThanOrEqual(savedAt);
    }
  });

  const savedAtOf = async (store: KeyValueStore): Promise<number> =>
    Math.max(...Object.values((await savedEntry(store))?.desks ?? {}).map((e) => (e as { savedAtMs: number }).savedAtMs));

  it('a second status at 9 min 59 s makes no findRequestType call and no cache write', async () => {
    const { seeder, fake, store, clock, probed } = setup({ desks: 6 });
    await seeder.status();
    const firstSaved = JSON.stringify(await savedEntry(store));
    fake.callLog.length = 0;
    clock.now = (await savedAtOf(store)) + ELIGIBILITY_CACHE_MS - 1_000;
    const second = await seeder.status();
    expect(probed()).toEqual([]);
    expect(second.serviceDesks).toHaveLength(6);
    expect(JSON.stringify(await savedEntry(store))).toBe(firstSaved);
  });

  it('at exactly ten minutes every desk is probed again and the entries are saved anew', async () => {
    const { seeder, fake, store, clock, probed } = setup({ desks: 4 });
    await seeder.status();
    const firstSavedAt = await savedAtOf(store);
    fake.callLog.length = 0;
    clock.now = firstSavedAt + ELIGIBILITY_CACHE_MS;
    await seeder.status();
    expect(probed().sort()).toEqual(['1', '2', '3', '4']);
    expect(await savedAtOf(store)).toBeGreaterThan(firstSavedAt);
  });

  it('a desk that became ineligible is noticed only after the entry expires', async () => {
    const { seeder, fake, clock } = setup({ desks: 3 });
    await seeder.status();
    fake.desksWithoutRequestType.add('2');
    clock.now += 60_000;
    expect((await seeder.status()).serviceDesks.map((x) => x.id)).toEqual(['1', '2', '3']);
    clock.now += ELIGIBILITY_CACHE_MS;
    const later = await seeder.status();
    expect(later.serviceDesks.map((x) => x.id)).toEqual(['1', '3']);
  });

  it('a desk that became eligible is noticed after expiry and a desk that disappeared leaves the cache', async () => {
    const { seeder, fake, store, clock } = setup({ desks: 3 });
    fake.desksWithoutRequestType.add('3');
    expect((await seeder.status()).serviceDesks.map((x) => x.id)).toEqual(['1', '2']);
    fake.desksWithoutRequestType.delete('3');
    fake.projects.delete('D2');
    clock.now += ELIGIBILITY_CACHE_MS + 1;
    expect((await seeder.status()).serviceDesks.map((x) => x.id)).toEqual(['1', '3']);
    expect(Object.keys((await savedEntry(store))?.desks ?? {}).sort()).toEqual(['1', '3']);
  });

  it('a desk missing from the saved map is probed while the fresh ones are reused', async () => {
    const { seeder, fake, clock, probed } = setup({ desks: 3 });
    await seeder.status();
    fake.projects.set('D4', { key: 'D4', name: 'Desk 4', type: 'service_desk', serviceDeskId: '4' });
    fake.callLog.length = 0;
    clock.now += 1_000;
    const status = await seeder.status();
    expect(probed()).toEqual(['4']);
    expect(status.serviceDesks.map((x) => x.id)).toEqual(['1', '2', '3', '4']);
  });

  it.each([
    ['a string', 'garbage'],
    ['null', null],
    ['an array', []],
    ['a number', 7],
    ['desks as a number', { desks: 5 }],
    ['desks as an array', { desks: [{ eligible: true, savedAtMs: START }] }],
    ['a null entry', { desks: { '1': null } }],
    ['a string flag', { desks: { '1': { eligible: 'yes', savedAtMs: START } } }],
    ['a missing time', { desks: { '1': { eligible: true } } }],
    ['a time that is not a number', { desks: { '1': { eligible: true, savedAtMs: 'now' } } }],
    ['an ineligible entry dated in the future', { desks: { '1': { eligible: false, savedAtMs: START + 9_999_999_999 } } }],
  ])('ignores %s in the saved value and probes again', async (_label, value) => {
    const { seeder, store, probed } = setup({ desks: 2 });
    await store.set(DESK_ELIGIBILITY_CACHE_KEY, value);
    const status = await seeder.status();
    expect(probed().sort()).toEqual(['1', '2']);
    expect(status.serviceDesks.map((x) => x.id)).toEqual(['1', '2']);
    const repaired = await savedEntry(store);
    expect(Object.keys(repaired?.desks ?? {}).sort()).toEqual(['1', '2']);
  });

  it('a corrupt entry for one desk does not stop the valid entry for another being reused', async () => {
    const { seeder, store, probed, clock } = setup({ desks: 2 });
    await store.set(DESK_ELIGIBILITY_CACHE_KEY, {
      desks: { '1': { eligible: 'maybe' }, '2': { eligible: true, savedAtMs: clock.now } },
    });
    await seeder.status();
    expect(probed()).toEqual(['1']);
  });

  it('a failed probe saves nothing, so the next status probes again', async () => {
    const { seeder, fake, store } = setup({ desks: 3 });
    fake.failNext('findRequestType', new TransientApiError());
    await expect(seeder.status()).rejects.toBeInstanceOf(TransientApiError);
    expect(await savedEntry(store)).toBeUndefined();
    const status = await seeder.status();
    expect(status.serviceDesks).toHaveLength(3);
  });

  it('a fresh saved result is reused even when the live state has changed', async () => {
    const { seeder, store, fake } = setup({ desks: 2 });
    await store.set(DESK_ELIGIBILITY_CACHE_KEY, { desks: { '1': { eligible: true, savedAtMs: START } } });
    fake.desksWithoutRequestType.add('1');
    fake.desksWithoutRequestType.add('2');
    const status = await seeder.status();
    // desk 1 is fresh in the cache and still reported eligible; desk 2 is probed and found ineligible
    expect(status.serviceDesks.map((x) => x.id)).toEqual(['1']);
    expect(status.blockedReason).toBeUndefined();
  });
});

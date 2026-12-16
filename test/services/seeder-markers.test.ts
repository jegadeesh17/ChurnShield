import { NEEDS_AUTHENTICATION_ERR } from '@forge/api/out/api/errors';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryJiraJsm } from '../../src/adapters/fake/jira-jsm-fake';
import { SEED_CONCURRENCY } from '../../src/config';
import { ApiError, MarkersRejectedError, NotVisibleError, TransientApiError } from '../../src/ports/jira-jsm';
import { DATASET } from '../../src/services/seeder/dataset';
import { loadLedger, type SeedLedger } from '../../src/services/seeder/ledger';
import { createSeeder, type SeedProgress, type SeedTarget } from '../../src/services/seeder/seeder';
import { SEED_ALREADY_PRESENT, SEED_LOADED, SEED_MARKERS_REJECTED, SEED_REMOVED } from '../../src/shared/messages';
import { toAdminViewModel } from '../../src/frontend/admin-view-model';
import { MemoryStore } from '../../src/storage/kv';

const TARGET: SeedTarget = { serviceDeskId: '1', engineeringProjectKey: 'PLAT' };
const OTHER_TARGET: SeedTarget = { serviceDeskId: '2', engineeringProjectKey: 'PLAT' };
const NOW = Date.parse('2026-12-15T10:00:00Z');
const EXPECTED_TEXT =
  "This service project's screens do not allow labels or organizations. Select Remove demo data, then pick a company-managed service project.";

function setup() {
  const fake = new InMemoryJiraJsm({
    projects: [
      { key: 'ITS', name: 'IT Support', type: 'service_desk' as const, serviceDeskId: '1' },
      { key: 'OPS', name: 'Operations', type: 'service_desk' as const, serviceDeskId: '2' },
      { key: 'PLAT', name: 'Platform', type: 'software' as const },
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

async function loadAll(seeder: Seeder, target: SeedTarget = TARGET): Promise<SeedProgress> {
  for (let i = 0; i < 100; i++) {
    const progress = await seeder.loadStep(target);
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
const ledgerOf = async (store: MemoryStore): Promise<SeedLedger> => (await loadLedger(store)) as SeedLedger;
const consentError = (): Error => Object.assign(new Error('consent'), { name: NEEDS_AUTHENTICATION_ERR });

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('marker order (AC-75)', () => {
  it('a load sets the property, then labels, then the organization, for every item', async () => {
    const { fake, seeder } = setup();
    const progress = await loadAll(seeder);
    expect(progress.message).toBe(SEED_LOADED);
    const byKey = new Map<string, string[]>();
    for (const entry of fake.markerOrder) {
      const [key, step] = entry.split(':');
      byKey.set(key, [...(byKey.get(key) ?? []), step]);
    }
    expect(byKey.size).toBe(DATASET.length);
    for (const steps of byKey.values()) {
      expect(steps[0]).toBe('property');
      expect(steps[1]).toBe('labels');
      expect(steps.length === 2 || (steps.length === 3 && steps[2] === 'organizations')).toBe(true);
    }
    expect([...byKey.values()].filter((steps) => steps.length === 3)).toHaveLength(
      DATASET.filter((spec) => spec.organization).length,
    );
  });

  it('the fake sets the property before it rejects labels, and the Organizations field is not tried', async () => {
    const { fake } = setup();
    fake.rejectLabels = true;
    const key = await fake.createRequest({ serviceDeskId: '1', requestTypeId: 'rt', summary: 's', description: 'd' });
    await expect(fake.setSeedMarkers(key, { seedId: 's1', itemId: 'U1', organizationId: '1' })).rejects.toBeInstanceOf(
      MarkersRejectedError,
    );
    expect(fake.seedProperties.get(key)).toEqual({ seedId: 's1', itemId: 'U1' });
    expect(fake.labels.get(key)).toBeUndefined();
    expect(fake.markerOrder).toEqual([`${key}:property`, `${key}:labels`]);
  });

  it('the fake sets property and labels before it rejects the Organizations field', async () => {
    const { fake } = setup();
    fake.rejectOrganizations = true;
    const org = await fake.createOrganization('Acme [demo]', '1');
    const key = await fake.createRequest({ serviceDeskId: '1', requestTypeId: 'rt', summary: 's', description: 'd' });
    await expect(fake.setSeedMarkers(key, { seedId: 's1', itemId: 'U1', organizationId: org.id })).rejects.toBeInstanceOf(
      MarkersRejectedError,
    );
    expect(fake.seedProperties.has(key)).toBe(true);
    expect(fake.labels.get(key)?.has('churnshield-demo')).toBe(true);
    expect((await fake.getRequests([key]))[0].organizations).toEqual([]);
  });

  it('the fake keeps other failures as they were: an unknown organization is ApiError 400, an unknown key NotVisibleError', async () => {
    const { fake } = setup();
    const key = await fake.createRequest({ serviceDeskId: '1', requestTypeId: 'rt', summary: 's', description: 'd' });
    await expect(fake.setSeedMarkers(key, { seedId: 's', itemId: 'U1', organizationId: '999' })).rejects.toBeInstanceOf(ApiError);
    await expect(fake.setSeedMarkers('ITS-9999', { seedId: 's', itemId: 'U1' })).rejects.toBeInstanceOf(NotVisibleError);
  });
});

describe('a load stops when the screens reject markers (AC-75)', () => {
  for (const [name, flag] of [
    ['labels', 'rejectLabels'],
    ['the Organizations field', 'rejectOrganizations'],
  ] as const) {
    it(`a 400 on ${name} stops the load with a warning, the named reason and nothing further created`, async () => {
      const { fake, store, seeder } = setup();
      fake[flag] = true;
      const progress = await loadAll(seeder);
      expect(progress.done).toBe(true);
      expect(progress.outcome).toBe('warning');
      expect(progress.phase).toBe('blocked');
      expect(progress.message).toBe(EXPECTED_TEXT);
      expect(progress.message).toBe(SEED_MARKERS_REJECTED);
      expect(progress.status.blockedReason).toBe(EXPECTED_TEXT);
      expect(progress.status.state).toBe('partial');
      const ledger = await ledgerOf(store);
      expect(ledger.status).toBe('loading');
      expect(ledger.blocked).toEqual({ reason: 'markers-rejected' });
      // Each rejected item stays `created` with its property set; it is not marked. Items never reached have none.
      const created = Object.entries(ledger.items).filter(([, item]) => item.state === 'created' && item.kind === 'issue');
      const halfMarked = created.filter(([, item]) => fake.seedProperties.has(item.key as string));
      expect(halfMarked.length).toBeGreaterThan(0);
      expect(halfMarked.length).toBeLessThanOrEqual(SEED_CONCURRENCY);
      for (const [id, item] of halfMarked) {
        expect(fake.seedProperties.get(item.key as string)).toEqual({ itemId: id, seedId: ledger.seedId });
      }
      // No link, no shaping, no read of the observed SLA, and no more marker calls than workers.
      expect(ledger.observedSla).toBeUndefined();
      expect(fake.links).toHaveLength(0);
      expect(fake.callLog.some((c) => c === 'moveToWaitingForCustomer')).toBe(false);
      expect(fake.callLog.filter((c) => c === 'setSeedMarkers').length).toBeLessThanOrEqual(DATASET.length);
      expect(Object.keys(ledger.items).some((id) => id.startsWith('shape:') || id.startsWith('link:'))).toBe(false);
    });

    it(`a second Load after a 400 on ${name} is refused with the same text and calls nothing`, async () => {
      const { fake, store, seeder } = setup();
      fake[flag] = true;
      await loadAll(seeder);
      const before = { ledger: await ledgerOf(store), writes: fake.writeLog.length, markers: fake.markerOrder.length };
      const again = await seeder.loadStep(TARGET);
      expect(again.outcome).toBe('refused');
      expect(again.message).toBe(EXPECTED_TEXT);
      expect(again.status.blockedReason).toBe(EXPECTED_TEXT);
      expect(fake.writeLog).toHaveLength(before.writes);
      expect(fake.markerOrder).toHaveLength(before.markers);
      expect(await ledgerOf(store)).toEqual(before.ledger);
    });

    it(`status() after a 400 on ${name} reports the reason, and the page disables Load but not Remove`, async () => {
      const { fake, seeder } = setup();
      fake[flag] = true;
      await loadAll(seeder);
      const status = await seeder.status();
      expect(status.blockedReason).toBe(EXPECTED_TEXT);
      const vm = toAdminViewModel({ status, busy: false, serviceDeskId: '1', engineeringProjectKey: 'PLAT' } as never);
      expect(vm.blockedText).toBe(EXPECTED_TEXT);
      expect(vm.loadEnabled).toBe(false);
      expect(vm.removeEnabled).toBe(true);
    });
  }

  it('a 400 only on the Organizations field still marks the items that have no organization', async () => {
    const { fake, store, seeder } = setup();
    fake.rejectOrganizations = true;
    await loadAll(seeder);
    const ledger = await ledgerOf(store);
    expect(ledger.items.bug.state).toBe('marked');
    for (const [id, item] of Object.entries(ledger.items)) {
      const spec = DATASET.find((s) => s.id === id);
      if (spec?.organization) expect(item.state, id).not.toBe('marked');
    }
  });

  it('other statuses keep their mapping: a transient failure is rethrown and no blocked reason is recorded', async () => {
    const { fake, store, seeder } = setup();
    fake.failNext('setSeedMarkers', new TransientApiError());
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    expect((await ledgerOf(store)).blocked).toBeUndefined();
    const progress = await loadAll(seeder);
    expect(progress.message).toBe(SEED_LOADED);
  });

  it('an ApiError that is not a screen rejection is rethrown, not turned into a stop', async () => {
    const { fake, store, seeder } = setup();
    fake.failNext('setSeedMarkers', new ApiError(422));
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(ApiError);
    expect((await ledgerOf(store)).blocked).toBeUndefined();
  });

  it('a limited number of items are in flight when the first rejection arrives', async () => {
    const { fake, seeder } = setup();
    fake.rejectLabels = true;
    await loadAll(seeder);
    expect(fake.markerOrder.filter((e) => e.endsWith(':property')).length).toBeLessThanOrEqual(SEED_CONCURRENCY);
  });

  it('a load that was not blocked is unaffected, and a loaded ledger carries no blocked field', async () => {
    const { store, seeder } = setup();
    expect((await loadAll(seeder)).message).toBe(SEED_LOADED);
    expect((await ledgerOf(store)).blocked).toBeUndefined();
    expect((await seeder.loadStep(TARGET)).message).toBe(SEED_ALREADY_PRESENT);
    expect((await seeder.status()).blockedReason).toBeUndefined();
  });
});

describe('Remove after a stopped load (AC-76)', () => {
  for (const flag of ['rejectLabels', 'rejectOrganizations'] as const) {
    it(`deletes every created item, including the half-marked one, after ${flag}`, async () => {
      const { fake, store, seeder } = setup();
      fake[flag] = true;
      await loadAll(seeder);
      const ledger = await ledgerOf(store);
      const half = Object.values(ledger.items).find((item) => item.kind === 'issue' && item.state === 'created');
      expect(half?.key).toBeDefined();
      const created = Object.values(ledger.items).filter((item) => item.kind === 'issue').length;
      const orgs = fake.organizations.size;
      expect(created).toBeGreaterThan(0);
      expect(orgs).toBeGreaterThan(0);
      const progress = await removeAll(seeder);
      expect(progress.message).toBe(SEED_REMOVED);
      expect(progress.outcome).toBe('success');
      expect(progress.status.foundNotDeleted).toBeUndefined();
      expect(progress.status.state).toBe('none');
      expect(fake.issues.size).toBe(0);
      expect(fake.organizations.size).toBe(0);
      expect(await loadLedger(store)).toBeUndefined();
    });
  }

  it('Remove is allowed while the load is blocked, and the status shows removing without the blocked text', async () => {
    let now = NOW;
    const fake = new InMemoryJiraJsm({
      projects: [
        { key: 'ITS', name: 'IT Support', type: 'service_desk' as const, serviceDeskId: '1' },
        { key: 'PLAT', name: 'Platform', type: 'software' as const },
      ],
      issues: [],
    });
    fake.accountId = 'acct-1';
    const store = new MemoryStore();
    let n = 0;
    const seeder = createSeeder({ port: fake, store, clock: () => (now += 1_000), newId: () => `id-${++n}`, accountId: 'acct-1' });
    fake.rejectLabels = true;
    await loadAll(seeder);
    const first = await seeder.removeStep();
    if (!first.done) expect(first.status.blockedReason).toBeUndefined();
    const last = first.done ? first : await removeAll(seeder);
    expect(last.status.state).toBe('none');
  });

  it('Remove calls setSeedMarkers for each created item, treats MarkersRejectedError as marked and deletes the item', async () => {
    const { fake, store, seeder } = setup();
    fake.rejectLabels = true;
    await loadAll(seeder);
    const createdCount = Object.values((await ledgerOf(store)).items).filter(
      (item) => item.kind === 'issue' && item.state === 'created',
    ).length;
    expect(createdCount).toBeGreaterThan(0);
    const callsBefore = fake.callLog.filter((c) => c === 'setSeedMarkers').length;
    const progress = await removeAll(seeder);
    expect(fake.callLog.filter((c) => c === 'setSeedMarkers').length - callsBefore).toBe(createdCount);
    expect(progress.outcome).toBe('success');
    expect(fake.issues.size).toBe(0);
  });

  it('a half-marked item whose reporter is someone else is skipped and reported, not deleted', async () => {
    const { fake, store, seeder } = setup();
    fake.rejectLabels = true;
    await loadAll(seeder);
    const ledger = await ledgerOf(store);
    const [id, half] = Object.entries(ledger.items).find(([, item]) => item.kind === 'issue' && item.state === 'created') as [
      string,
      { key: string },
    ];
    const stored = fake.issues.get(half.key);
    if (!stored) throw new Error(`${id} missing`);
    stored.reporterAccountId = 'someone-else';
    const progress = await removeAll(seeder);
    expect(progress.outcome).toBe('warning');
    expect(progress.status.foundNotDeleted).toContain(half.key);
    expect(fake.issues.has(half.key)).toBe(true);
  });

  it('a half-marked item whose property was lost is skipped and reported, not deleted', async () => {
    const { fake, store, seeder } = setup();
    fake.rejectLabels = true;
    await loadAll(seeder);
    const ledger = await ledgerOf(store);
    const half = Object.values(ledger.items).find((item) => item.kind === 'issue' && item.state === 'created') as { key: string };
    // Remove the property after the load, as if the user cleared it before the rejected call could stand.
    const original = fake.setSeedMarkers.bind(fake);
    fake.setSeedMarkers = async (key, markers) => {
      try {
        await original(key, markers);
      } finally {
        if (key === half.key) fake.seedProperties.delete(key);
      }
    };
    const progress = await removeAll(seeder);
    expect(progress.status.foundNotDeleted).toContain(half.key);
    expect(fake.issues.has(half.key)).toBe(true);
  });

  it('a later Load after Remove works on another project', async () => {
    const { fake, store, seeder } = setup();
    fake.rejectLabels = true;
    await loadAll(seeder);
    await removeAll(seeder);
    fake.rejectLabels = false;
    const progress = await loadAll(seeder, OTHER_TARGET);
    expect(progress.message).toBe(SEED_LOADED);
    expect(progress.status.state).toBe('loaded');
    expect(progress.status.blockedReason).toBeUndefined();
    const ledger = await ledgerOf(store);
    expect(ledger.serviceProjectKey).toBe('OPS');
    expect(ledger.blocked).toBeUndefined();
    for (const spec of DATASET) expect(ledger.items[spec.id]?.state).toBe('marked');
  });

  it('a Remove with no half-marked items still reports the usual result after a clean load', async () => {
    const { seeder } = setup();
    await loadAll(seeder);
    expect((await removeAll(seeder)).message).toBe(SEED_REMOVED);
  });
});

describe('the consent error passes through each marker call (AC-66, AC-67)', () => {
  it('a load rejects with the same object and records no blocked reason', async () => {
    const err = consentError();
    const { fake, store, seeder } = setup();
    fake.failNext('setSeedMarkers', err);
    await expect(loadAll(seeder)).rejects.toBe(err);
    expect((await ledgerOf(store)).blocked).toBeUndefined();
  });

  it('a removal of a created item rejects with the same object', async () => {
    const err = consentError();
    const { fake, seeder } = setup();
    fake.rejectLabels = true;
    await loadAll(seeder);
    fake.failNext('setSeedMarkers', err);
    await expect(removeAll(seeder)).rejects.toBe(err);
  });

  it('a removal of a created item does not swallow other errors from setSeedMarkers', async () => {
    const { fake, seeder } = setup();
    fake.rejectLabels = true;
    await loadAll(seeder);
    fake.failNext('setSeedMarkers', new TransientApiError());
    await expect(removeAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
  });
});

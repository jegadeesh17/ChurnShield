import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryJiraJsm } from '../../src/adapters/fake/jira-jsm-fake';
import { TransientApiError } from '../../src/ports/jira-jsm';
import { createImpactService } from '../../src/services/impact-service';
import { loadLedger, saveLedger } from '../../src/services/seeder/ledger';
import { createSeeder, type SeedProgress, type SeedTarget } from '../../src/services/seeder/seeder';
import { SEED_LOADED } from '../../src/shared/messages';
import { MemoryStore } from '../../src/storage/kv';

const TARGET: SeedTarget = { serviceDeskId: '1', engineeringProjectKey: 'PLAT' };
const NOW = 1_000;
const HOUR = 3_600_000;

function setup() {
  const fake = new InMemoryJiraJsm({
    projects: [
      { key: 'ITS', name: 'IT Support', type: 'service_desk', serviceDeskId: '1' },
      { key: 'PLAT', name: 'Platform', type: 'software' },
    ],
    issues: [],
  });
  const store = new MemoryStore();
  let n = 0;
  const seeder = createSeeder({ port: fake, store, clock: () => NOW, newId: () => `id-${++n}`, accountId: 'acct-1' });
  return { fake, store, seeder };
}

async function loadAll(seeder: ReturnType<typeof setup>['seeder'], maxSteps = 100): Promise<SeedProgress> {
  for (let i = 0; i < maxSteps; i++) {
    const progress = await seeder.loadStep(TARGET);
    if (progress.done) return progress;
  }
  throw new Error('load did not finish');
}

const count = (fake: InMemoryJiraJsm, method: string) => fake.writeLog.filter((w) => w.method === method).length;

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('seeder SLA shaping', () => {
  it('moves U5 to waiting for customer when the transition exists, and adds no comment', async () => {
    const { fake, store, seeder } = setup();
    fake.waitingTransitionKeys.add('ITS-5');
    await loadAll(seeder);
    const ledger = await loadLedger(store);

    const u5 = ledger?.items.U5?.key as string;
    expect(u5).toBe('ITS-5');
    expect(fake.comments).toEqual([]);
    expect(count(fake, 'addPublicComment')).toBe(0);
    expect(fake.writeLog.filter((w) => w.method === 'moveToWaitingForCustomer').map((w) => w.key)).toEqual([u5]);
    expect(fake.issues.get(u5)?.sla).toEqual({ kind: 'paused' });
    const shaping = Object.entries(ledger?.items ?? {}).filter(([, i]) => i.kind === 'shaping');
    expect(shaping.map(([id, i]) => [id, i.state])).toEqual([['shape:waiting:U5', 'done']]);
  });

  it('carries on when U5 has no waiting transition', async () => {
    const { fake, seeder } = setup();
    const progress = await loadAll(seeder);
    expect(progress.status.state).toBe('loaded');
    expect(count(fake, 'moveToWaitingForCustomer')).toBe(0);
    expect(fake.comments).toEqual([]);
  });

  it('records a failed shaping call but still finishes the load with the plain loaded message', async () => {
    const { fake, store, seeder } = setup();
    fake.waitingTransitionKeys.add('ITS-5');
    fake.failNext('moveToWaitingForCustomer', new TransientApiError());
    const progress = await loadAll(seeder);
    expect(progress.done).toBe(true);
    expect(progress.message).toBe(SEED_LOADED);
    expect(progress.status.state).toBe('loaded');
    const ledger = await loadLedger(store);
    expect(ledger?.status).toBe('loaded');
    const states = Object.values(ledger?.items ?? {})
      .filter((i) => i.kind === 'shaping')
      .map((i) => i.state);
    expect(states).toEqual(['unresolved']);
    expect(fake.issues.get('ITS-5')?.sla).toEqual({ kind: 'none' });
  });

  it('does not repeat a shaping call that already finished when a later step resumes', async () => {
    const { fake, seeder } = setup();
    fake.waitingTransitionKeys.add('ITS-5');
    fake.failNext('getRequests', new TransientApiError()); // fails the observe phase after shaping
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    await loadAll(seeder);
    expect(count(fake, 'moveToWaitingForCustomer')).toBe(1);
  });
});

describe('seeder observe phase', () => {
  it('stores the SLA states of the five planted requests in the ledger and finishes the load', async () => {
    const { fake, store, seeder } = setup();
    const create = fake.createRequest.bind(fake);
    const slaByIndex = [
      { kind: 'running', breachAtMs: NOW + HOUR },
      { kind: 'breached' },
      { kind: 'running', breachAtMs: NOW + 23 * HOUR },
      { kind: 'paused' },
      { kind: 'none' },
    ] as const;
    let n = 0;
    fake.createRequest = async (input) => {
      const key = await create(input);
      const sla = slaByIndex[n++];
      const issue = fake.issues.get(key);
      if (issue) issue.sla = sla ?? { kind: 'breached' }; // distractors are created last and must not be counted
      return key;
    };

    const progress = await loadAll(seeder);
    const expected = { breached: 1, nearBreach: 1, onTrack: 1, paused: 1, noSla: 1, notVisible: 0 };
    expect(progress.done).toBe(true);
    expect(progress.status.state).toBe('loaded');
    expect(progress.status.observedSla).toEqual(expected);
    const ledger = await loadLedger(store);
    expect(ledger?.status).toBe('loaded');
    expect(ledger?.observedSla).toEqual(expected);
  });

  it('reports the planted requests whose SLA the user cannot see as notVisible (ADR-0027)', async () => {
    const { fake, store, seeder } = setup();
    fake.slaInvisibleKeys.add('ITS-2');
    fake.slaInvisibleKeys.add('ITS-4');
    const progress = await loadAll(seeder);
    expect(progress.status.observedSla?.notVisible).toBe(2);
    expect((await loadLedger(store))?.observedSla?.notVisible).toBe(2);
    const o = progress.status.observedSla!;
    expect(o.breached + o.nearBreach + o.onTrack + o.paused + o.noSla + (o.notVisible ?? 0)).toBe(5);
  });

  it('reads a ledger written before notVisible existed without error (ADR-0027)', async () => {
    const { store, seeder } = setup();
    await loadAll(seeder);
    const ledger = (await loadLedger(store))!;
    const old = { ...ledger.observedSla! };
    delete old.notVisible;
    await saveLedger(store, { ...ledger, observedSla: old });
    const status = await seeder.status();
    expect(status.observedSla).toEqual(old);
    expect(status.observedSla?.notVisible).toBeUndefined();
  });

  it('AC-38: the freshly loaded bug shows no linked requests, priority Low and no mismatch', async () => {
    const { fake, seeder } = setup();
    const progress = await loadAll(seeder);
    const bug = progress.status.created.bug as string;
    const panel = await createImpactService({ port: fake, clock: () => NOW }).getPanel(bug);
    expect(panel.state).toBe('ok');
    if (panel.state !== 'ok') return;
    expect(panel.priorityName).toBe('Low');
    expect(panel.impact.openCount).toBe(0);
    expect(panel.impact.distinctOrganizationCount).toBe(0);
    expect(panel.impact.noOrganizationCount).toBe(0);
    expect(panel.impact.level).toBe('None');
    expect(panel.impact.mismatch).toBe(false);
  });

  it('AC-34: a full load makes at most 50 port calls', async () => {
    const { fake, seeder } = setup();
    await loadAll(seeder);
    expect(fake.callLog.length).toBeLessThanOrEqual(50);
  });

  it('runs the observation last, after the markers and any shaping', async () => {
    const { fake, seeder } = setup();
    fake.waitingTransitionKeys.add('ITS-5');
    await loadAll(seeder);
    const order = fake.callLog;
    expect(order.lastIndexOf('setSeedMarkers')).toBeLessThan(order.indexOf('moveToWaitingForCustomer'));
    expect(order.lastIndexOf('moveToWaitingForCustomer')).toBeLessThan(order.lastIndexOf('getRequests'));
    // The bug is read only for the priority read-back right after it is created, never by the observation.
    expect(order.lastIndexOf('getBug')).toBeLessThan(order.indexOf('createRequest'));
  });

  it('leaves the ledger loading and retries the observation on the next step when the read fails', async () => {
    const { fake, store, seeder } = setup();
    fake.failNext('getRequests', new TransientApiError());
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    expect((await loadLedger(store))?.status).toBe('loading');
    const progress = await loadAll(seeder);
    expect(progress.status.observedSla).toBeDefined();
    expect((await loadLedger(store))?.status).toBe('loaded');
    expect(count(fake, 'createBug')).toBe(1);
    expect(count(fake, 'createRequest')).toBe(8);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryJiraJsm } from '../../src/adapters/fake/jira-jsm-fake';
import { TransientApiError } from '../../src/ports/jira-jsm';
import { createImpactService } from '../../src/services/impact-service';
import { loadLedger } from '../../src/services/seeder/ledger';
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
  it('adds one public comment to L6 and moves L4 to waiting for customer when the transition exists', async () => {
    const { fake, store, seeder } = setup();
    fake.waitingTransitionKeys.add('ITS-4');
    await loadAll(seeder);
    const ledger = await loadLedger(store);

    const l6 = ledger?.items.L6?.key as string;
    const l4 = ledger?.items.L4?.key as string;
    expect(l4).toBe('ITS-4');
    expect(fake.comments).toEqual([{ key: l6, body: 'Thanks, we are investigating.' }]);
    expect(fake.writeLog.filter((w) => w.method === 'moveToWaitingForCustomer').map((w) => w.key)).toEqual([l4]);
    expect(fake.issues.get(l4)?.sla).toEqual({ kind: 'paused' });
    const shaping = Object.values(ledger?.items ?? {}).filter((i) => i.kind === 'shaping');
    expect(shaping).toHaveLength(2);
    for (const item of shaping) expect(item.state).toBe('done');
  });

  it('carries on when L4 has no waiting transition', async () => {
    const { fake, seeder } = setup();
    const progress = await loadAll(seeder);
    expect(progress.status.state).toBe('loaded');
    expect(count(fake, 'moveToWaitingForCustomer')).toBe(0);
    expect(fake.comments).toHaveLength(1);
  });

  it('records a failed shaping call but still finishes the load with the plain loaded message', async () => {
    const { fake, store, seeder } = setup();
    fake.failNext('addPublicComment', new TransientApiError());
    const progress = await loadAll(seeder);
    expect(progress.done).toBe(true);
    expect(progress.message).toBe(SEED_LOADED);
    expect(progress.status.state).toBe('loaded');
    const ledger = await loadLedger(store);
    expect(ledger?.status).toBe('loaded');
    const states = Object.values(ledger?.items ?? {})
      .filter((i) => i.kind === 'shaping')
      .map((i) => i.state)
      .sort();
    expect(states).toEqual(['done', 'unresolved']);
    expect(fake.comments).toEqual([]);
  });

  it('does not repeat a shaping call that already finished when a later step resumes', async () => {
    const { fake, seeder } = setup();
    fake.failNext('getRequests', new TransientApiError()); // fails the observe phase after shaping
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    await loadAll(seeder);
    expect(fake.comments).toHaveLength(1);
  });
});

describe('seeder observe phase', () => {
  it('stores the SLA states the panel observes in the ledger and finishes the load', async () => {
    const { fake, store, seeder } = setup();
    const create = fake.createRequest.bind(fake);
    const slaByIndex = [
      { kind: 'running', breachAtMs: NOW + HOUR },
      { kind: 'breached' },
      { kind: 'running', breachAtMs: NOW + 23 * HOUR },
      { kind: 'paused' },
      { kind: 'none' },
      { kind: 'running', breachAtMs: NOW + 8 * HOUR },
    ] as const;
    let n = 0;
    fake.createRequest = async (input) => {
      const key = await create(input);
      const sla = slaByIndex[n++];
      const issue = fake.issues.get(key);
      if (issue && sla) issue.sla = sla;
      return key;
    };

    const progress = await loadAll(seeder);
    const expected = { breached: 1, nearBreach: 1, onTrack: 2, paused: 1, noSla: 1 };
    expect(progress.done).toBe(true);
    expect(progress.status.state).toBe('loaded');
    expect(progress.status.observedSla).toEqual(expected);
    const ledger = await loadLedger(store);
    expect(ledger?.status).toBe('loaded');
    expect(ledger?.observedSla).toEqual(expected);
  });

  it('AC-38: the seeded bug shows 6 open requests, 3 organizations, 1 without, Critical and a mismatch', async () => {
    const { fake, seeder } = setup();
    const progress = await loadAll(seeder);
    const bug = progress.status.created.bug as string;
    const panel = await createImpactService({ port: fake, clock: () => NOW }).getPanel(bug);
    expect(panel.state).toBe('ok');
    if (panel.state !== 'ok') return;
    expect(panel.priorityName).toBe('Low');
    expect(panel.impact.openCount).toBe(6);
    expect(panel.impact.distinctOrganizationCount).toBe(3);
    expect(panel.impact.noOrganizationCount).toBe(1);
    expect(panel.impact.level).toBe('Critical');
    expect(panel.impact.mismatch).toBe(true);
  });

  it('AC-34: a full load makes at most 70 port calls', async () => {
    const { fake, seeder } = setup();
    await loadAll(seeder);
    expect(fake.callLog.length).toBeLessThanOrEqual(70);
  });

  it('runs shaping after the links and the observation last', async () => {
    const { fake, seeder } = setup();
    await loadAll(seeder);
    const order = fake.callLog;
    expect(order.lastIndexOf('createRelatesLink')).toBeLessThan(order.indexOf('addPublicComment'));
    expect(order.lastIndexOf('addPublicComment')).toBeLessThan(order.lastIndexOf('getRequests'));
  });

  it('leaves the ledger loading and retries the observation on the next step when the panel read fails', async () => {
    const { fake, store, seeder } = setup();
    fake.failNext('getRequests', new TransientApiError());
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    expect((await loadLedger(store))?.status).toBe('loading');
    const progress = await loadAll(seeder);
    expect(progress.status.observedSla).toBeDefined();
    expect((await loadLedger(store))?.status).toBe('loaded');
    expect(count(fake, 'createBug')).toBe(1);
    expect(count(fake, 'createRequest')).toBe(13);
  });
});

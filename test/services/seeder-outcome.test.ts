import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NEEDS_AUTHENTICATION_ERR } from '@forge/api/out/api/errors';
import { InMemoryJiraJsm } from '../../src/adapters/fake/jira-jsm-fake';
import { NotVisibleError, TransientApiError } from '../../src/ports/jira-jsm';
import { hashAccount, loadLedger, saveLedger, type SeedLedger } from '../../src/services/seeder/ledger';
import { createSeeder, type SeedOutcome, type SeedProgress, type SeedTarget } from '../../src/services/seeder/seeder';
import {
  MESSAGES,
  NO_SERVICE_PROJECT,
  SEED_ALREADY_PRESENT,
  SEED_BUSY,
  SEED_LOADED,
  SEED_LOADED_WITH_UNRESOLVED,
  SEED_NOTHING_TO_REMOVE,
  SEED_NOTHING_TO_REMOVE_FOUND,
  SEED_OTHER_ADMIN,
  SEED_REMOVED,
  SEED_REMOVED_WITH_SKIPPED,
  SEED_REMOVING,
} from '../../src/shared/messages';
import { MemoryStore, SEED_LOCK_KEY } from '../../src/storage/kv';

const TARGET: SeedTarget = { serviceDeskId: '1', engineeringProjectKey: 'PLAT' };
const NOW = Date.parse('2026-12-15T10:00:00Z');

function setup(opts: { service?: boolean; clock?: () => number } = {}) {
  const fake = new InMemoryJiraJsm({
    projects: [
      ...(opts.service === false ? [] : [{ key: 'ITS', name: 'IT Support', type: 'service_desk' as const, serviceDeskId: '1' }]),
      { key: 'PLAT', name: 'Platform', type: 'software' as const },
    ],
    issues: [],
  });
  fake.now = () => NOW;
  fake.accountId = 'acct-1';
  const store = new MemoryStore();
  let n = 0;
  const clock = opts.clock ?? (() => NOW);
  const seederFor = (accountId: string) => createSeeder({ port: fake, store, clock, newId: () => `id-${++n}`, accountId });
  return { fake, store, seeder: seederFor('acct-1'), seederFor };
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

function ledgerFor(accountId: string, over: Partial<SeedLedger> = {}): SeedLedger {
  return {
    version: 1,
    seedId: 'seed-1',
    status: 'loading',
    loadedByHash: hashAccount('seed-1', accountId),
    serviceDeskId: '1',
    serviceProjectKey: 'ITS',
    engineeringProjectKey: 'PLAT',
    items: {},
    updatedAtMs: 1,
    ...over,
  };
}

function expectOutcome(progress: SeedProgress, outcome: SeedOutcome, message?: string): void {
  expect(progress.outcome).toBe(outcome);
  if (message !== undefined) expect(progress.message).toBe(message);
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('seeder step outcome (AC-35, AC-36, AC-37)', () => {
  it('success: a step that still has work to do', async () => {
    let now = 0;
    const { seeder } = setup({ clock: () => (now += 1_000) });
    const first = await seeder.loadStep(TARGET);
    expect(first.done).toBe(false);
    expectOutcome(first, 'success');
  });

  it('success: a removal step that still has work to do', async () => {
    let now = NOW;
    const { seeder } = setup({ clock: () => (now += 1_000) });
    await loadAll(seeder);
    const first = await seeder.removeStep();
    expect(first.done).toBe(false);
    expectOutcome(first, 'success');
  });

  it('success: demo data loaded', async () => {
    const { seeder } = setup();
    expectOutcome(await loadAll(seeder), 'success', SEED_LOADED);
  });

  it('success: demo data already present', async () => {
    const { seeder } = setup();
    await loadAll(seeder);
    expectOutcome(await seeder.loadStep(TARGET), 'success', SEED_ALREADY_PRESENT);
  });

  it('success: demo data removed', async () => {
    const { seeder } = setup();
    await loadAll(seeder);
    expectOutcome(await removeAll(seeder), 'success', SEED_REMOVED);
  });

  it('success: nothing to remove', async () => {
    const { seeder } = setup();
    expectOutcome(await removeAll(seeder), 'success', SEED_NOTHING_TO_REMOVE);
  });

  it('warning: loaded with unresolved items', async () => {
    const { fake, seeder } = setup();
    fake.failNext('createRequest', new TransientApiError());
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    expectOutcome(await loadAll(seeder), 'warning', SEED_LOADED_WITH_UNRESOLVED);
  });

  it('warning: removed with items found but not deleted', async () => {
    const { fake, seeder } = setup();
    await loadAll(seeder);
    fake.labels.clear();
    fake.failNext('deleteIssue', new NotVisibleError());
    expectOutcome(await removeAll(seeder), 'warning', SEED_REMOVED_WITH_SKIPPED);
  });

  it('warning: no ledger but labelled issues found and not deleted', async () => {
    const { fake, seeder } = setup();
    fake.addIssue({ key: 'ITS-70', projectKey: 'ITS', summary: 'Labelled by someone', reporterAccountId: 'acct-1' });
    fake.labels.set('ITS-70', new Set(['churnshield-demo']));
    const progress = await removeAll(seeder);
    expectOutcome(progress, 'warning', SEED_NOTHING_TO_REMOVE_FOUND);
    expect(fake.issues.has('ITS-70')).toBe(true);
  });

  it('refused: another run holds the lock, and nothing changes', async () => {
    const { fake, store, seeder } = setup();
    await store.set(SEED_LOCK_KEY, { token: 'other', expiresAtMs: NOW + 30_000 });
    expectOutcome(await seeder.loadStep(TARGET), 'refused', SEED_BUSY);
    expectOutcome(await seeder.removeStep(), 'refused', SEED_BUSY);
    expect(fake.writeLog).toEqual([]);
    expect(await loadLedger(store)).toBeUndefined();
  });

  it('refused: removal in progress, and the ledger is unchanged', async () => {
    let now = NOW;
    const { store, seeder } = setup({ clock: () => (now += 1_000) });
    await loadAll(seeder);
    expect((await seeder.removeStep()).done).toBe(false);
    const before = await loadLedger(store);
    expectOutcome(await seeder.loadStep(TARGET), 'refused', SEED_REMOVING);
    expect(await loadLedger(store)).toEqual(before);
  });

  it('refused: a partial load started by another administrator, and nothing changes', async () => {
    const { fake, store, seederFor } = setup();
    const ledger = ledgerFor('acct-1');
    await saveLedger(store, ledger);
    const other = seederFor('acct-2');
    expectOutcome(await other.loadStep(), 'refused', SEED_OTHER_ADMIN);
    expect(fake.writeLog).toEqual([]);
    expect(await loadLedger(store)).toEqual(ledger);
  });

  it('refused: an unknown project choice, and no ledger is created', async () => {
    const { fake, store, seeder } = setup();
    const progress = await seeder.loadStep({ serviceDeskId: 'nope', engineeringProjectKey: 'PLAT' });
    expectOutcome(progress, 'refused', MESSAGES['invalid-input']);
    expect(await loadLedger(store)).toBeUndefined();
    expect(fake.writeLog).toEqual([]);
  });

  it('refused: no project choice and no ledger, and no ledger is created', async () => {
    const { fake, store, seeder } = setup();
    const progress = await seeder.loadStep();
    expect(progress.phase).toBe('invalid');
    expectOutcome(progress, 'refused', MESSAGES['invalid-input']);
    expect(await loadLedger(store)).toBeUndefined();
    expect(fake.writeLog).toEqual([]);
  });

  it('refused: the site is blocked', async () => {
    const { fake, seeder } = setup({ service: false });
    expectOutcome(await seeder.loadStep(TARGET), 'refused', NO_SERVICE_PROJECT);
    expect(fake.writeLog).toEqual([]);
  });

  it('a load step with no choice continues a recorded load of the same administrator', async () => {
    const { store, seeder } = setup();
    await saveLedger(store, ledgerFor('acct-1'));
    const progress = await seeder.loadStep();
    expect(progress.done).toBe(true);
    expectOutcome(progress, 'success', SEED_LOADED);
    expect((await loadLedger(store))?.serviceProjectKey).toBe('ITS');
  });
});

describe('seeder status target and startedByYou (ADR-0023)', () => {
  it('has neither target nor startedByYou when no load is recorded', async () => {
    const { seeder } = setup();
    const status = await seeder.status();
    expect(status.state).toBe('none');
    expect(status.target).toBeUndefined();
    expect(status.startedByYou).toBeUndefined();
  });

  it('has neither after a removal finishes', async () => {
    const { seeder } = setup();
    await loadAll(seeder);
    const removed = await removeAll(seeder);
    expect(removed.status.target).toBeUndefined();
    expect(removed.status.startedByYou).toBeUndefined();
  });

  it('shows the target with names for a partial load', async () => {
    let now = 0;
    const { seeder } = setup({ clock: () => (now += 1_000) });
    const first = await seeder.loadStep(TARGET);
    expect(first.status.state).toBe('partial');
    const expected = {
      serviceProjectKey: 'ITS',
      serviceProjectName: 'IT Support',
      engineeringProjectKey: 'PLAT',
      engineeringProjectName: 'Platform',
    };
    expect(first.status.target).toEqual(expected);
    expect(first.status.startedByYou).toBe(true);
    expect((await seeder.status()).target).toEqual(expected);
  });

  it('shows the target for a loaded state', async () => {
    const { seeder } = setup();
    const done = await loadAll(seeder);
    expect(done.status.state).toBe('loaded');
    expect(done.status.target?.serviceProjectName).toBe('IT Support');
    expect(done.status.startedByYou).toBe(true);
  });

  it('shows the target for a removing state', async () => {
    let now = NOW;
    const { seeder } = setup({ clock: () => (now += 1_000) });
    await loadAll(seeder);
    const first = await seeder.removeStep();
    expect(first.status.state).toBe('removing');
    expect(first.status.target).toEqual({
      serviceProjectKey: 'ITS',
      serviceProjectName: 'IT Support',
      engineeringProjectKey: 'PLAT',
      engineeringProjectName: 'Platform',
    });
    expect(first.status.startedByYou).toBe(true);
  });

  it('falls back to the project key when the administrator cannot see the project', async () => {
    const { store, seeder } = setup();
    await saveLedger(store, ledgerFor('acct-1', { serviceProjectKey: 'HIDDEN', engineeringProjectKey: 'SECRET' }));
    const status = await seeder.status();
    expect(status.target).toEqual({
      serviceProjectKey: 'HIDDEN',
      serviceProjectName: 'HIDDEN',
      engineeringProjectKey: 'SECRET',
      engineeringProjectName: 'SECRET',
    });
  });

  it('startedByYou is true for the loading administrator and false for another', async () => {
    const { store, seederFor } = setup();
    await saveLedger(store, ledgerFor('acct-1'));
    expect((await seederFor('acct-1').status()).startedByYou).toBe(true);
    const other = await seederFor('acct-2').status();
    expect(other.startedByYou).toBe(false);
    expect(other.target?.serviceProjectKey).toBe('ITS');
    const refused = await seederFor('acct-2').loadStep();
    expect(refused.status.startedByYou).toBe(false);
  });

  it('never puts an account id, a hash or the seed id in any step or status payload', async () => {
    const { store, seederFor } = setup();
    const seeder = seederFor('acct-secret-1');
    await saveLedger(store, ledgerFor('acct-secret-1', { seedId: 'seed-secret-1', loadedByHash: hashAccount('seed-secret-1', 'acct-secret-1') }));
    const hash = hashAccount('seed-secret-1', 'acct-secret-1');
    const payloads = [
      await seeder.status(),
      await seederFor('acct-secret-2').loadStep(),
      await seeder.loadStep(),
      await seeder.removeStep(),
    ].map((p) => JSON.stringify(p));
    for (const json of payloads) {
      expect(json).not.toContain('acct-secret');
      expect(json).not.toContain('seed-secret-1');
      expect(json).not.toContain(hash);
      expect(json).not.toContain('loadedByHash');
      expect(json).not.toContain('seedId');
    }
  });
});

describe('consent error (AC-66)', () => {
  const consent = (): Error => Object.assign(new Error('needs authentication'), { name: NEEDS_AUTHENTICATION_ERR });

  it('loadStep rejects with the same object instead of returning a refusal', async () => {
    const { fake, seeder } = setup();
    const err = consent();
    fake.failNext('createOrganization', err);
    await expect(loadAll(seeder)).rejects.toBe(err);
  });

  it('removeStep rejects with the same object instead of returning a refusal', async () => {
    const { fake, seeder } = setup();
    await loadAll(seeder);
    const err = consent();
    fake.failNext('readSeedEvidence', err);
    await expect(removeAll(seeder)).rejects.toBe(err);
  });
});

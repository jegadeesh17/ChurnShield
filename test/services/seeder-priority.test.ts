import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NEEDS_AUTHENTICATION_ERR } from '@forge/api/out/api/errors';
import { InMemoryJiraJsm } from '../../src/adapters/fake/jira-jsm-fake';
import { NotVisibleError, TransientApiError } from '../../src/ports/jira-jsm';
import { DATASET } from '../../src/services/seeder/dataset';
import { hashAccount, loadLedger, saveLedger, type SeedLedger } from '../../src/services/seeder/ledger';
import { createSeeder, type SeedProgress, type SeedTarget } from '../../src/services/seeder/seeder';
import { SEED_LOADED, SEED_LOADED_WITH_UNRESOLVED, seedPriorityWarning } from '../../src/shared/messages';
import { MemoryStore } from '../../src/storage/kv';

const TARGET: SeedTarget = { serviceDeskId: '1', engineeringProjectKey: 'PLAT' };
const NOW = Date.parse('2026-12-15T10:00:00Z');

/** Priorities as a site lists them: [id, name] pairs. */
const site = (...pairs: [string, string][]) => pairs.map(([id, name]) => ({ id, name }));

function setup(priorities?: { id: string; name: string }[]) {
  const fake = new InMemoryJiraJsm({
    projects: [
      { key: 'ITS', name: 'IT Support', type: 'service_desk' as const, serviceDeskId: '1' },
      { key: 'PLAT', name: 'Platform', type: 'software' as const },
    ],
    issues: [],
  });
  if (priorities) fake.priorities = priorities;
  const clock = () => NOW;
  fake.now = clock;
  fake.accountId = 'acct-1';
  const store = new MemoryStore();
  let n = 0;
  const seeder = createSeeder({ port: fake, store, clock, newId: () => `id-${++n}`, accountId: 'acct-1' });
  return { fake, store, seeder };
}
type Setup = ReturnType<typeof setup>;

async function loadAll(seeder: Setup['seeder'], maxSteps = 100): Promise<SeedProgress> {
  for (let i = 0; i < maxSteps; i++) {
    const progress = await seeder.loadStep(TARGET);
    if (progress.done) return progress;
  }
  throw new Error('load did not finish');
}

async function removeAll(seeder: Setup['seeder'], maxSteps = 100): Promise<SeedProgress> {
  for (let i = 0; i < maxSteps; i++) {
    const progress = await seeder.removeStep();
    if (progress.done) return progress;
  }
  throw new Error('removal did not finish');
}

const calls = (fake: InMemoryJiraJsm, method: string) => fake.callLog.filter((c) => c === method).length;
const edits = (fake: InMemoryJiraJsm) => fake.writeLog.filter((w) => w.method === 'setPriority');
const consent = (): Error => Object.assign(new Error('needs authentication'), { name: NEEDS_AUTHENTICATION_ERR });

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('sample bug priority after load', () => {
  it('AC-69: create accepts the priority, so the bug is read back once and never edited', async () => {
    const { fake, store, seeder } = setup();
    const progress = await loadAll(seeder);

    expect(calls(fake, 'setPriority')).toBe(0);
    expect(progress.outcome).toBe('success');
    expect(progress.message).toBe(SEED_LOADED);
    expect(progress.status.bugPriority).toEqual({ name: 'Low', lowEquivalent: true });
    expect((await loadLedger(store))?.bugPriority).toEqual({ name: 'Low', lowEquivalent: true, editTried: false });
  });

  it('AC-69: create ignores the priority and the edit is accepted, so the final priority is Low and the step succeeds', async () => {
    const { fake, store, seeder } = setup();
    fake.ignorePriorityOnCreate = true;
    fake.defaultPriorityName = 'Medium';
    const progress = await loadAll(seeder);

    expect(edits(fake)).toHaveLength(1);
    expect(edits(fake)[0]).toMatchObject({ priorityId: '4' });
    expect(progress.outcome).toBe('success');
    expect(progress.message).toBe(SEED_LOADED);
    expect(progress.status.bugPriority).toEqual({ name: 'Low', lowEquivalent: true });
    expect((await loadLedger(store))?.bugPriority).toEqual({ name: 'Low', lowEquivalent: true, editTried: true });
    const bugKey = progress.status.created.bug as string;
    expect((await fake.getBug(bugKey)).priorityName).toBe('Low');
  });

  it('AC-70: create and edit both fail, so the load finishes with a warning that names the priority', async () => {
    const { fake, store, seeder } = setup();
    fake.ignorePriorityOnCreate = true;
    fake.rejectPriorityEdit = true;
    fake.defaultPriorityName = 'Medium';
    const progress = await loadAll(seeder);

    expect(calls(fake, 'setPriority')).toBe(1);
    expect(progress.done).toBe(true);
    expect(progress.status.state).toBe('loaded');
    expect(progress.outcome).toBe('warning');
    expect(progress.message).toBe('Your project would not let us set priority Low; the sample bug has priority Medium.');
    expect(progress.status.bugPriority).toEqual({ name: 'Medium', lowEquivalent: false });
    expect((await loadLedger(store))?.bugPriority).toEqual({ name: 'Medium', lowEquivalent: false, editTried: true });
    // Loading continued past the bug: every request and organization exists.
    expect(progress.status.created.unlinked).toHaveLength(8);
  });

  it('AC-69: the ledger records what the read-back shows, not what was sent', async () => {
    const { fake, store, seeder } = setup();
    fake.ignorePriorityOnCreate = true;
    fake.rejectPriorityEdit = true;
    fake.defaultPriorityName = 'High';
    await loadAll(seeder);

    const sent = fake.writeLog.find((w) => w.method === 'createBug');
    expect(sent).toBeDefined();
    expect(calls(fake, 'getBug')).toBeGreaterThanOrEqual(2); // after create and after the edit
    expect((await loadLedger(store))?.bugPriority?.name).toBe('High');
  });

  it('AC-69: the read-back is not accepted when the edit leaves a different non-Low priority', async () => {
    const { fake, seeder } = setup();
    fake.ignorePriorityOnCreate = true;
    fake.defaultPriorityName = 'Highest';
    fake.rejectPriorityEdit = true;
    const progress = await loadAll(seeder);
    expect(progress.status.bugPriority).toEqual({ name: 'Highest', lowEquivalent: false });
  });

  it('AC-73: a site without any Low-equivalent priority gets no edit and the warning', async () => {
    const { fake, store, seeder } = setup(site(['1', 'Highest'], ['2', 'High'], ['3', 'Medium']));
    fake.defaultPriorityName = 'Medium';
    const progress = await loadAll(seeder);

    expect(calls(fake, 'setPriority')).toBe(0);
    expect(progress.outcome).toBe('warning');
    expect(progress.message).toBe(seedPriorityWarning('Medium'));
    expect((await loadLedger(store))?.bugPriority).toEqual({ name: 'Medium', lowEquivalent: false, editTried: true });
  });

  it('AC-70: a bug with no priority at all is reported as "none" in the warning', async () => {
    const { fake, seeder } = setup(site(['1', 'Highest'], ['2', 'High'], ['3', 'Medium']));
    const progress = await loadAll(seeder);

    expect(calls(fake, 'setPriority')).toBe(0);
    expect(progress.message).toBe(seedPriorityWarning('none'));
    expect(progress.status.bugPriority).toEqual({ name: 'none', lowEquivalent: false });
  });

  it('AC-70: the priority warning is added to, not lost behind, the unresolved-items message', async () => {
    const { fake, store, seeder } = setup();
    fake.ignorePriorityOnCreate = true;
    fake.rejectPriorityEdit = true;
    fake.defaultPriorityName = 'Medium';
    const bugKey = await fake.createBug({
      projectKey: 'PLAT', issueTypeId: '10001', summary: 'x', description: 'x', priority: { id: '4', name: 'Low' },
    });
    // Two issues carry the summary of an interrupted item, so recovery cannot prove which one is ours.
    const summary = DATASET.find((i) => i.id === 'U1')?.summary as string;
    for (let i = 0; i < 2; i++) {
      await fake.createRequest({ serviceDeskId: '1', requestTypeId: 'rt-1', summary, description: 'x' });
    }
    const ledger = partialLedger(bugKey);
    ledger.items.U1 = { kind: 'issue', state: 'creating', startedAtMs: NOW };
    await saveLedger(store, ledger);
    const progress = await loadAll(seeder);

    expect(progress.outcome).toBe('warning');
    expect(progress.message).toBe(`${SEED_LOADED_WITH_UNRESOLVED} ${seedPriorityWarning('Medium')}`);
  });
});

describe('sample bug priority edit safety', () => {
  it('AC-32: setPriority is only called with the ledger sample bug key', async () => {
    const { fake, store, seeder } = setup();
    // An unrelated bug exists on the site and must never be touched.
    const other = await fake.createBug({
      projectKey: 'PLAT', issueTypeId: '10001', summary: 'Someone else', description: 'x', priority: { id: '2', name: 'High' },
    });
    fake.ignorePriorityOnCreate = true;
    fake.defaultPriorityName = 'Medium';
    await loadAll(seeder);

    const ledgerBug = (await loadLedger(store))?.items.bug?.key;
    expect(ledgerBug).toBeDefined();
    expect(ledgerBug).not.toBe(other);
    expect(edits(fake).map((w) => w.key)).toEqual([ledgerBug]);
    expect((await fake.getBug(other)).priorityName).toBe('High');
  });

  it('AC-69: a step cut off after the edit started repeats the read-back and never edits a second time', async () => {
    const { fake, store, seeder } = setup();
    fake.ignorePriorityOnCreate = true;
    fake.defaultPriorityName = 'Medium';
    fake.failNext('setPriority', new TransientApiError());

    let failed = false;
    let progress: SeedProgress | undefined;
    for (let i = 0; i < 100; i++) {
      try {
        progress = await seeder.loadStep(TARGET);
      } catch (error) {
        if (!(error instanceof TransientApiError)) throw error;
        failed = true;
        const saved = (await loadLedger(store))?.bugPriority;
        expect(saved).toEqual({ name: 'Medium', lowEquivalent: false, editTried: true });
        continue;
      }
      if (progress.done) break;
    }
    expect(failed).toBe(true);
    expect(progress?.done).toBe(true);
    expect(calls(fake, 'setPriority')).toBe(1); // the failed call; never repeated
    expect(progress?.outcome).toBe('warning');
    expect(progress?.status.bugPriority).toEqual({ name: 'Medium', lowEquivalent: false });
  });

  it('AC-69: a resumed step with editTried already saved reads back, records the result and does not edit', async () => {
    const { fake, store, seeder } = setup();
    const bugKey = await fake.createBug({
      projectKey: 'PLAT', issueTypeId: '10001', summary: 'x', description: 'x', priority: { id: '3', name: 'Medium' },
    });
    await saveLedger(store, partialLedger(bugKey, { name: 'Medium', lowEquivalent: false, editTried: true }));
    const progress = await loadAll(seeder);

    expect(calls(fake, 'setPriority')).toBe(0);
    expect(progress.status.bugPriority).toEqual({ name: 'Medium', lowEquivalent: false });
    expect(progress.outcome).toBe('warning');
  });

  it('AC-69: the read-back after an interrupted edit picks up a priority that did land', async () => {
    const { fake, store, seeder } = setup();
    const bugKey = await fake.createBug({
      projectKey: 'PLAT', issueTypeId: '10001', summary: 'x', description: 'x', priority: { id: '4', name: 'Low' },
    });
    await saveLedger(store, partialLedger(bugKey, { name: 'Medium', lowEquivalent: false, editTried: true }));
    const progress = await loadAll(seeder);

    expect(calls(fake, 'setPriority')).toBe(0);
    expect(progress.status.bugPriority).toEqual({ name: 'Low', lowEquivalent: true });
    expect(progress.outcome).toBe('success');
  });

  it('a rejected edit surfaced as NotVisibleError is treated as rejected, not as a failed load', async () => {
    const { fake, seeder } = setup();
    fake.ignorePriorityOnCreate = true;
    fake.defaultPriorityName = 'Medium';
    fake.failNext('setPriority', new NotVisibleError());
    const progress = await loadAll(seeder);
    expect(progress.outcome).toBe('warning');
    expect(progress.status.bugPriority).toEqual({ name: 'Medium', lowEquivalent: false });
  });

  it('an unexpected error from the edit is not swallowed', async () => {
    const { fake, seeder } = setup();
    fake.ignorePriorityOnCreate = true;
    fake.defaultPriorityName = 'Medium';
    const boom = new Error('unexpected');
    fake.failNext('setPriority', boom);
    await expect(loadAll(seeder)).rejects.toBe(boom);
  });

  it('the consent error from the edit and the read-back passes through unchanged', async () => {
    for (const method of ['setPriority', 'getBug'] as const) {
      const { fake, seeder } = setup();
      fake.ignorePriorityOnCreate = true;
      fake.defaultPriorityName = 'Medium';
      const err = consent();
      fake.failNext(method, err);
      await expect(loadAll(seeder)).rejects.toBe(err);
    }
  });

  it('the consent error from the priority lookup passes through unchanged, before and after the bug is created', async () => {
    const before = setup();
    const err = consent();
    before.fake.failNext('findPriority', err);
    await expect(loadAll(before.seeder)).rejects.toBe(err);
    expect(calls(before.fake, 'createBug')).toBe(0);

    // The lookup before the edit is the second one: the first finds the priority for the create.
    const after = setup();
    after.fake.ignorePriorityOnCreate = true;
    after.fake.defaultPriorityName = 'Medium';
    const original = after.fake.findPriority.bind(after.fake);
    let lookups = 0;
    after.fake.findPriority = async (names, ids) => {
      lookups++;
      if (lookups === 2) throw err;
      return original(names, ids);
    };
    await expect(loadAll(after.seeder)).rejects.toBe(err);
    expect(calls(after.fake, 'setPriority')).toBe(0);
  });
});

describe('sample bug priority chosen by name, then by system id (AC-73)', () => {
  const sent = (fake: InMemoryJiraJsm) => {
    const created = fake.writeLog.find((w) => w.method === 'createBug');
    return created ? (fake.issues.get(created.key as string)?.priorityName ?? null) : null;
  };

  it('an English site picks Low by name and sends its id on create', async () => {
    const { fake, seeder } = setup();
    const create = vi.spyOn(fake, 'createBug');
    const progress = await loadAll(seeder);

    expect(create.mock.calls[0][0].priority).toEqual({ id: '4', name: 'Low' });
    expect(sent(fake)).toBe('Low');
    expect(calls(fake, 'setPriority')).toBe(0);
    expect(progress.outcome).toBe('success');
  });

  it('a site that has only Lowest picks it by name', async () => {
    const { fake, seeder } = setup(site(['1', 'Highest'], ['2', 'High'], ['3', 'Medium'], ['5', 'Lowest']));
    const create = vi.spyOn(fake, 'createBug');
    const progress = await loadAll(seeder);

    expect(create.mock.calls[0][0].priority).toEqual({ id: '5', name: 'Lowest' });
    expect(progress.status.bugPriority).toEqual({ name: 'Lowest', lowEquivalent: true });
  });

  it('AC-73: renamed priorities (Niedrig id 4, Hoch id 2) pick id 4, and the read-back counts it as Low with no edit', async () => {
    const { fake, store, seeder } = setup(
      site(['1', 'Höchste'], ['2', 'Hoch'], ['3', 'Mittel'], ['4', 'Niedrig'], ['5', 'Niedrigste']),
    );
    const create = vi.spyOn(fake, 'createBug');
    const progress = await loadAll(seeder);

    expect(create.mock.calls[0][0].priority).toEqual({ id: '4', name: 'Niedrig' });
    expect(calls(fake, 'setPriority')).toBe(0);
    expect(progress.outcome).toBe('success');
    expect(progress.message).toBe(SEED_LOADED);
    expect(progress.status.bugPriority).toEqual({ name: 'Niedrig', lowEquivalent: true });
    expect((await loadLedger(store))?.bugPriority).toEqual({ name: 'Niedrig', lowEquivalent: true, editTried: false });
  });

  it('AC-73: a site with id 5 but no id 4 picks id 5', async () => {
    const { fake, seeder } = setup(site(['1', 'Höchste'], ['2', 'Hoch'], ['3', 'Mittel'], ['5', 'Niedrigste']));
    const create = vi.spyOn(fake, 'createBug');
    const progress = await loadAll(seeder);

    expect(create.mock.calls[0][0].priority).toEqual({ id: '5', name: 'Niedrigste' });
    expect(calls(fake, 'setPriority')).toBe(0);
    expect(progress.status.bugPriority).toEqual({ name: 'Niedrigste', lowEquivalent: true });
  });

  it('AC-73: a name match wins over a system id that now means something else', async () => {
    const { fake, seeder } = setup(site(['1', 'Highest'], ['4', 'Medium'], ['9', 'Minor']));
    const create = vi.spyOn(fake, 'createBug');
    await loadAll(seeder);

    expect(create.mock.calls[0][0].priority).toEqual({ id: '9', name: 'Minor' });
  });

  it('AC-73: a site with neither a name nor id 4 or 5 creates the bug without a priority and applies AC-70', async () => {
    const { fake, store, seeder } = setup(site(['1', 'Höchste'], ['2', 'Hoch'], ['3', 'Mittel']));
    fake.defaultPriorityName = 'Mittel';
    const create = vi.spyOn(fake, 'createBug');
    const progress = await loadAll(seeder);

    expect(create.mock.calls[0][0].priority).toBeNull();
    expect(calls(fake, 'setPriority')).toBe(0);
    expect(progress.outcome).toBe('warning');
    expect(progress.message).toBe(seedPriorityWarning('Mittel'));
    expect((await loadLedger(store))?.bugPriority).toEqual({ name: 'Mittel', lowEquivalent: false, editTried: true });
    expect(progress.status.created.unlinked).toHaveLength(8);
  });

  it('the edit retry sends the same id the create used', async () => {
    const { fake, seeder } = setup(
      site(['1', 'Höchste'], ['2', 'Hoch'], ['3', 'Mittel'], ['4', 'Niedrig'], ['5', 'Niedrigste']),
    );
    fake.ignorePriorityOnCreate = true;
    fake.defaultPriorityName = 'Mittel';
    const create = vi.spyOn(fake, 'createBug');
    const progress = await loadAll(seeder);

    expect(create.mock.calls[0][0].priority).toEqual({ id: '4', name: 'Niedrig' });
    expect(edits(fake)).toHaveLength(1);
    expect(edits(fake)[0]).toMatchObject({ priorityId: '4' });
    expect(progress.status.bugPriority).toEqual({ name: 'Niedrig', lowEquivalent: true });
    expect(progress.outcome).toBe('success');
  });

  it('the edit retry on a site with only id 5 uses id 5', async () => {
    const { fake, seeder } = setup(site(['1', 'Höchste'], ['3', 'Mittel'], ['5', 'Niedrigste']));
    fake.ignorePriorityOnCreate = true;
    fake.defaultPriorityName = 'Mittel';
    await loadAll(seeder);

    expect(edits(fake).map((w) => w.priorityId)).toEqual(['5']);
  });

  it('a site whose id 4 is a custom non-Low priority is warned about after the one edit changes nothing', async () => {
    const { fake, seeder } = setup(site(['1', 'Highest'], ['3', 'Medium'], ['4', 'Urgent-ish']));
    fake.ignorePriorityOnCreate = true;
    fake.defaultPriorityName = 'Medium';
    fake.rejectPriorityEdit = true;
    const progress = await loadAll(seeder);

    expect(edits(fake)).toHaveLength(0);
    expect(calls(fake, 'setPriority')).toBe(1);
    expect(progress.outcome).toBe('warning');
    expect(progress.message).toBe(seedPriorityWarning('Medium'));
  });
});

/** A ledger as an interrupted load leaves it: the bug is created, nothing after it has started. */
function partialLedger(bugKey: string, bugPriority?: SeedLedger['bugPriority']): SeedLedger {
  return {
    version: 1,
    seedId: 'seed-1',
    status: 'loading',
    loadedByHash: hashAccount('seed-1', 'acct-1'),
    serviceDeskId: '1',
    serviceProjectKey: 'ITS',
    engineeringProjectKey: 'PLAT',
    items: { bug: { kind: 'issue', state: 'created', key: bugKey, startedAtMs: NOW } },
    ...(bugPriority ? { bugPriority } : {}),
    updatedAtMs: 1,
  };
}

describe('a ledger written before the priority was recorded', () => {
  it('a partial ledger without bugPriority resumes: the priority is read back and the load completes', async () => {
    const { fake, store, seeder } = setup();
    const bugKey = await fake.createBug({
      projectKey: 'PLAT', issueTypeId: '10001', summary: 'x', description: 'x', priority: { id: '4', name: 'Low' },
    });
    await saveLedger(store, partialLedger(bugKey));
    const progress = await loadAll(seeder);

    expect(progress.status.state).toBe('loaded');
    expect(progress.status.bugPriority).toEqual({ name: 'Low', lowEquivalent: true });
    expect(calls(fake, 'setPriority')).toBe(0);
    expect(progress.outcome).toBe('success');
  });

  it('a partial ledger without bugPriority and a bug that is not Low gets its one edit on resume', async () => {
    const { fake, store, seeder } = setup();
    const bugKey = await fake.createBug({
      projectKey: 'PLAT', issueTypeId: '10001', summary: 'x', description: 'x', priority: { id: '2', name: 'High' },
    });
    await saveLedger(store, partialLedger(bugKey));
    const progress = await loadAll(seeder);

    expect(edits(fake)).toEqual([{ method: 'setPriority', key: bugKey, priorityId: '4' }]);
    expect(progress.status.bugPriority).toEqual({ name: 'Low', lowEquivalent: true });
  });

  it('a loaded ledger without bugPriority shows no priority, reports "already present" and still removes everything', async () => {
    const { fake, store, seeder } = setup();
    await loadAll(seeder);
    const loaded = await loadLedger(store);
    if (!loaded) throw new Error('no ledger');
    const older: SeedLedger = { ...loaded };
    delete older.bugPriority;
    await saveLedger(store, older);

    const status = await seeder.status();
    expect(status.state).toBe('loaded');
    expect(status.bugPriority).toBeUndefined();
    const again = await seeder.loadStep(TARGET);
    expect(again.outcome).toBe('success');
    expect(again.status.bugPriority).toBeUndefined();

    const removed = await removeAll(seeder);
    expect(removed.status.state).toBe('none');
    expect(fake.issues.size).toBe(0);
    expect(await loadLedger(store)).toBeUndefined();
  });

  it('removal of a ledger that carries bugPriority deletes the ledger and the demo data', async () => {
    const { fake, store, seeder } = setup();
    fake.ignorePriorityOnCreate = true;
    fake.rejectPriorityEdit = true;
    fake.defaultPriorityName = 'Medium';
    await loadAll(seeder);
    const removed = await removeAll(seeder);

    expect(removed.status.state).toBe('none');
    expect(removed.status.bugPriority).toBeUndefined();
    expect(fake.issues.size).toBe(0);
    expect(await loadLedger(store)).toBeUndefined();
  });
});

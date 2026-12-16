import { NEEDS_AUTHENTICATION_ERR } from '@forge/api/out/api/errors';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryJiraJsm } from '../../src/adapters/fake/jira-jsm-fake';
import { NotVisibleError, TransientApiError } from '../../src/ports/jira-jsm';
import { DATASET, ORGANIZATION_NAMES } from '../../src/services/seeder/dataset';
import { loadLedger } from '../../src/services/seeder/ledger';
import { createSeeder, orgItemId, type SeedProgress, type SeedTarget } from '../../src/services/seeder/seeder';
import {
  NO_REQUEST_TYPE,
  SEED_NOTHING_TO_REMOVE,
  SEED_NOTHING_TO_REMOVE_FOUND,
  SEED_REMOVED,
  SEED_REMOVED_WITH_SKIPPED,
} from '../../src/shared/messages';
import { MemoryStore, SEED_LEDGER_KEY, SEED_LOCK_KEY } from '../../src/storage/kv';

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
  fake.accountId = 'acct-1';
  const store = new MemoryStore();
  let n = 0;
  const seederFor = (accountId: string) =>
    createSeeder({ port: fake, store, clock: () => NOW, newId: () => `id-${++n}`, accountId });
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

/** Wraps a create method so the item is created and the call then fails, as after a timeout. */
function failAfterCreate(fake: InMemoryJiraJsm, method: 'createOrganization' | 'createRequest', onCall: number): void {
  const original = (fake[method] as (...a: unknown[]) => Promise<unknown>).bind(fake);
  let calls = 0;
  (fake as unknown as Record<string, unknown>)[method] = async (...args: unknown[]) => {
    const result = await original(...args);
    if (++calls === onCall) throw new TransientApiError();
    return result;
  };
}

const consentError = (): Error => Object.assign(new Error('needs authentication'), { name: NEEDS_AUTHENTICATION_ERR });
const countWrites = (fake: InMemoryJiraJsm, method: string): number => fake.writeLog.filter((w) => w.method === method).length;

/** The page text for a hidden project, written out here so a change to the wording is noticed. */
const notVisible = (key: string): string =>
  `The demo data is in project ${key}, which you can no longer see. Ask a Jira administrator who can see ${key} to remove it.`;
const orgExists = (name: string): string =>
  `An organization named \u201c${name}\u201d already exists and was not created by ChurnShield, so we did not use or delete it. Select Remove demo data, rename that organization in Jira Service Management, then load again.`;

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('AC-81: a demo organization the app did not record creating', () => {
  it('stops the load with the named reason, reports the name and never creates, uses or deletes it', async () => {
    const { fake, store, seeder } = setup();
    const name = ORGANIZATION_NAMES[1];
    const existing = await fake.createOrganization(name, '1');
    fake.writeLog.length = 0;

    const progress = await loadAll(seeder);

    expect(progress.done).toBe(true);
    expect(progress.outcome).toBe('warning');
    expect(progress.phase).toBe('blocked');
    expect(progress.message).toBe(orgExists(name));
    expect(progress.status.blockedReason).toBe(orgExists(name));
    expect(progress.status.foundNotDeleted).toEqual([name]);
    const ledger = await loadLedger(store);
    expect(ledger?.blocked).toEqual({ reason: 'organization-exists', name });
    expect(ledger?.status).toBe('loading');
    expect(ledger?.items[orgItemId(name)]).toBeUndefined();
    expect(fake.organizations.get(existing.id)).toEqual({ id: existing.id, name, userCount: 0 });
    // Only the organization before it was created; nothing after the stop, and no bug or request.
    expect(countWrites(fake, 'createOrganization')).toBe(1);
    expect(fake.issues.size).toBe(0);
  });

  it('keeps refusing a later Load with the same text and changes nothing', async () => {
    const { fake, store, seeder } = setup();
    await fake.createOrganization(ORGANIZATION_NAMES[0], '1');
    await loadAll(seeder);
    const before = await loadLedger(store);
    const writes = fake.writeLog.length;

    const again = await loadAll(seeder);

    expect(again.outcome).toBe('refused');
    expect(again.message).toBe(orgExists(ORGANIZATION_NAMES[0]));
    expect(again.status.foundNotDeleted).toEqual([ORGANIZATION_NAMES[0]]);
    expect(await loadLedger(store)).toEqual(before);
    expect(fake.writeLog).toHaveLength(writes);
  });

  it('a following Remove deletes what the ledger created, leaves the other organization and reports it by name', async () => {
    const { fake, seeder } = setup();
    const name = ORGANIZATION_NAMES[2];
    const existing = await fake.createOrganization(name, '1');
    await loadAll(seeder);
    expect(fake.organizations.size).toBe(3); // the first two were created by the load, the third was already there

    const removed = await removeAll(seeder);

    expect(removed.outcome).toBe('warning');
    expect(removed.message).toBe(SEED_REMOVED_WITH_SKIPPED);
    expect(removed.status.foundNotDeleted).toEqual([name]);
    expect(fake.organizations.has(existing.id)).toBe(true);
    expect(fake.organizations.size).toBe(1);
    expect(fake.writeLog.filter((w) => w.method === 'deleteOrganization')).toHaveLength(2);
    expect(fake.writeLog.some((w) => w.method === 'deleteOrganization' && w.id === existing.id)).toBe(false);
  });

  it('a Remove with no ledger reports a demo organization it did not create and deletes nothing', async () => {
    const { fake, seeder } = setup();
    const name = ORGANIZATION_NAMES[1];
    const existing = await fake.createOrganization(name, '1');
    fake.writeLog.length = 0;

    const removed = await removeAll(seeder);

    expect(removed.outcome).toBe('warning');
    expect(removed.message).toBe(SEED_NOTHING_TO_REMOVE_FOUND);
    expect(removed.status.foundNotDeleted).toEqual([name]);
    expect(fake.organizations.has(existing.id)).toBe(true);
    expect(fake.writeLog).toHaveLength(0);
  });

  it('AC-81: a Remove with no ledger lists the organizations once for all the dataset names', async () => {
    const { fake, seeder } = setup();
    await fake.createOrganization(ORGANIZATION_NAMES[0], '1');
    await fake.createOrganization(ORGANIZATION_NAMES[2], '1');
    fake.callLog.length = 0;

    const removed = await removeAll(seeder);

    expect(fake.callLog.filter((c) => c === 'listOrganizations')).toHaveLength(1);
    expect(fake.callLog).not.toContain('findOrganizationByName');
    expect(removed.status.foundNotDeleted).toEqual([ORGANIZATION_NAMES[0], ORGANIZATION_NAMES[2]].sort());
  });

  it('AC-81: a Remove with no ledger ignores organizations that are not in the dataset', async () => {
    const { fake, seeder } = setup();
    await fake.createOrganization('Someone Else [demo]', '1');

    const removed = await removeAll(seeder);

    expect(removed.outcome).toBe('success');
    expect(removed.message).toBe(SEED_NOTHING_TO_REMOVE);
    expect(removed.status.foundNotDeleted).toBeUndefined();
  });

  it('AC-81: a Remove with no ledger finishes with "nothing to remove" when the organization list is not visible (403 or 404)', async () => {
    const { fake, seeder } = setup();
    fake.failNext('listOrganizations', new NotVisibleError());

    const removed = await removeAll(seeder);

    expect(removed.done).toBe(true);
    expect(removed.outcome).toBe('success');
    expect(removed.message).toBe(SEED_NOTHING_TO_REMOVE);
    expect(removed.status.foundNotDeleted).toBeUndefined();
  });

  it('AC-81: a hidden organization list does not hide labelled issues that are found', async () => {
    const { fake, seeder } = setup();
    fake.addIssue({ key: 'ITS-70', projectKey: 'ITS', summary: 'Labelled by someone', reporterAccountId: 'acct-1' });
    fake.labels.set('ITS-70', new Set(['churnshield-demo']));
    fake.failNext('listOrganizations', new NotVisibleError());

    const removed = await removeAll(seeder);

    expect(removed.message).toBe(SEED_NOTHING_TO_REMOVE_FOUND);
    expect(removed.status.foundNotDeleted).toEqual(['ITS-70']);
  });

  it('a Remove with no ledger still fails on a transient error and on the consent error while listing organizations', async () => {
    const transient = setup();
    transient.fake.failNext('listOrganizations', new TransientApiError());
    await expect(removeAll(transient.seeder)).rejects.toBeInstanceOf(TransientApiError);

    const consent = setup();
    const error = consentError();
    consent.fake.failNext('listOrganizations', error);
    await expect(removeAll(consent.seeder)).rejects.toBe(error);
    expect(consent.fake.organizations.size).toBe(0);
  });

  it('a Remove with no ledger and no demo organization reports nothing found', async () => {
    const { seeder } = setup();
    const removed = await removeAll(seeder);
    expect(removed.outcome).toBe('success');
    expect(removed.status.foundNotDeleted).toBeUndefined();
  });

  it('an organization created by an earlier step of the same load is still reused on resume and deleted on Remove', async () => {
    const { fake, store, seeder } = setup();
    failAfterCreate(fake, 'createOrganization', 1);
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    expect((await loadLedger(store))?.items[orgItemId(ORGANIZATION_NAMES[0])]?.state).toBe('creating');

    const progress = await loadAll(seeder);

    expect(progress.status.state).toBe('loaded');
    expect(progress.outcome).toBe('success');
    const ledger = await loadLedger(store);
    const first = ledger?.items[orgItemId(ORGANIZATION_NAMES[0])];
    expect(first?.createdByUs).toBe(true);
    expect(fake.organizations.size).toBe(ORGANIZATION_NAMES.length);
    expect(countWrites(fake, 'createOrganization')).toBe(ORGANIZATION_NAMES.length);

    const removed = await removeAll(seeder);
    expect(removed.message).toBe(SEED_REMOVED);
    expect(fake.organizations.size).toBe(0);
  });

  it('a recorded creating organization that already has customers is not deleted by Remove', async () => {
    const { fake, seeder } = setup();
    failAfterCreate(fake, 'createOrganization', 1);
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    const landed = await fake.findOrganizationByName(ORGANIZATION_NAMES[0]);
    const stored = fake.organizations.get(landed?.id as string);
    if (stored) stored.userCount = 2;
    await loadAll(seeder);

    const removed = await removeAll(seeder);

    expect(removed.outcome).toBe('warning');
    expect(removed.status.foundNotDeleted).toEqual([ORGANIZATION_NAMES[0]]);
    expect(fake.organizations.has(landed?.id as string)).toBe(true);
  });

  it('a lookup that fails transiently is not read as "no such organization"', async () => {
    const { fake, store, seeder } = setup();
    fake.failNext('findOrganizationByName', new TransientApiError());
    await expect(loadAll(seeder)).rejects.toBeInstanceOf(TransientApiError);
    expect(fake.organizations.size).toBe(0);
    expect((await loadLedger(store))?.blocked).toBeUndefined();
  });
});

describe('AC-82: a recorded project the user can no longer see', () => {
  /** A load interrupted after its ledger exists, so both steps below have a ledger to check. */
  async function interrupted() {
    const ctx = setup();
    ctx.fake.failNext('createRequest', new TransientApiError());
    await expect(loadAll(ctx.seeder)).rejects.toBeInstanceOf(TransientApiError);
    return ctx;
  }

  for (const key of ['ITS', 'PLAT']) {
    it(`a load and a remove step are refused with a message naming ${key} and change nothing`, async () => {
      const { fake, store, seeder } = await interrupted();
      fake.invisibleProjectKeys.add(key);
      const before = await loadLedger(store);
      const writes = fake.writeLog.length;

      const load = await seeder.loadStep(TARGET);
      expect(load).toMatchObject({ done: true, outcome: 'refused', message: notVisible(key) });
      const remove = await seeder.removeStep();
      expect(remove).toMatchObject({ done: true, outcome: 'refused', message: notVisible(key) });

      expect(fake.writeLog).toHaveLength(writes);
      expect(await loadLedger(store)).toEqual(before);
    });
  }

  it('names the service project first when neither project can be seen', async () => {
    const { fake, seeder } = await interrupted();
    fake.invisibleProjectKeys.add('ITS');
    fake.invisibleProjectKeys.add('PLAT');
    expect((await seeder.loadStep(TARGET)).message).toBe(notVisible('ITS'));
  });

  it('a project that no longer exists counts as not visible', async () => {
    const { fake, seeder } = await interrupted();
    fake.projects.delete('PLAT');
    expect((await seeder.removeStep()).message).toBe(notVisible('PLAT'));
  });

  it('proceeds when both projects are visible', async () => {
    const { fake, seeder } = await interrupted();
    const progress = await loadAll(seeder);
    expect(progress.status.state).toBe('loaded');
    expect(fake.callLog.filter((c) => c === 'canBrowseProject').length).toBeGreaterThanOrEqual(2);
    const removed = await removeAll(seeder);
    expect(removed.outcome).not.toBe('refused');
    expect(fake.issues.size).toBe(0);
  });

  it('is named even when the hidden service project leaves the site with no listed service project', async () => {
    const { fake, seeder } = await interrupted();
    fake.invisibleProjectKeys.add('ITS');
    fake.projects.delete('ITS'); // the desk list no longer shows it either
    const progress = await seeder.loadStep(TARGET);
    expect(progress.message).toBe(notVisible('ITS'));
    expect(progress.outcome).toBe('refused');
  });

  it('does nothing when there is no ledger', async () => {
    const { fake, seeder } = setup();
    const progress = await seeder.removeStep();
    expect(progress.outcome).toBe('success');
    expect(fake.callLog).not.toContain('canBrowseProject');
  });

  it('a transient error from the permission check is thrown, not read as "cannot see"', async () => {
    const { fake, store, seeder } = await interrupted();
    const before = await loadLedger(store);
    fake.failNext('canBrowseProject', new TransientApiError());
    await expect(seeder.loadStep(TARGET)).rejects.toBeInstanceOf(TransientApiError);
    fake.failNext('canBrowseProject', new TransientApiError());
    await expect(seeder.removeStep()).rejects.toBeInstanceOf(TransientApiError);
    expect(await loadLedger(store)).toEqual(before);
    expect((await loadAll(seeder)).status.state).toBe('loaded');
  });

  it('the consent error from the permission check passes through unchanged', async () => {
    const { fake, seeder } = await interrupted();
    const consent = consentError();
    fake.failNext('canBrowseProject', consent);
    await expect(seeder.loadStep(TARGET)).rejects.toBe(consent);
    fake.failNext('canBrowseProject', consent);
    await expect(seeder.removeStep()).rejects.toBe(consent);
  });
});

describe('AC-83: a keyless leftover found by a different administrator', () => {
  const request = DATASET.find((i) => i.id === 'U1');
  const summary = request?.summary as string;

  /** Admin 1 starts a load whose first request create fails before landing, so U1 stays `creating` with no key. */
  async function interruptedByFirstAdmin() {
    const ctx = setup();
    ctx.fake.failNext('createRequest', new TransientApiError());
    await expect(loadAll(ctx.seeder)).rejects.toBeInstanceOf(TransientApiError);
    expect((await loadLedger(ctx.store))?.items.U1).toMatchObject({ state: 'creating' });
    return ctx;
  }
  const leftover = (fake: InMemoryJiraJsm, extra: { key?: string; projectKey?: string; created?: number } = {}) =>
    fake.addIssue({
      key: extra.key ?? 'ITS-77',
      projectKey: extra.projectKey ?? 'ITS',
      summary,
      created: new Date(extra.created ?? NOW).toISOString(),
      reporterAccountId: 'someone-else',
    });

  it('a second admin removing reports an issue with the same summary from any reporter and does not delete it', async () => {
    const { fake, store, seederFor } = await interruptedByFirstAdmin();
    leftover(fake);
    fake.accountId = 'acct-2';

    const removed = await removeAll(seederFor('acct-2'));

    expect(removed.outcome).toBe('warning');
    expect(removed.message).toBe(SEED_REMOVED_WITH_SKIPPED);
    expect(removed.status.foundNotDeleted).toEqual(['ITS-77']);
    expect(fake.issues.has('ITS-77')).toBe(true);
    expect(fake.writeLog.some((w) => w.method === 'deleteIssue' && w.key === 'ITS-77')).toBe(false);
    expect(fake.seedProperties.has('ITS-77')).toBe(false);
    expect(await loadLedger(store)).toBeUndefined();
  });

  it('the loading admin removing also reports an issue another person reported', async () => {
    const { fake, seeder } = await interruptedByFirstAdmin();
    leftover(fake);
    const removed = await removeAll(seeder);
    expect(removed.status.foundNotDeleted).toEqual(['ITS-77']);
    expect(fake.issues.has('ITS-77')).toBe(true);
  });

  it('reports nothing when no issue has that summary', async () => {
    const { fake, seederFor } = await interruptedByFirstAdmin();
    fake.accountId = 'acct-2';
    const removed = await removeAll(seederFor('acct-2'));
    expect(removed.outcome).toBe('success');
    expect(removed.message).toBe(SEED_REMOVED);
    expect(removed.status.foundNotDeleted).toBeUndefined();
  });

  it('does not report an issue from another project or one created well before the load started', async () => {
    const { fake, seederFor } = await interruptedByFirstAdmin();
    leftover(fake, { key: 'PLAT-5', projectKey: 'PLAT' });
    leftover(fake, { key: 'ITS-3', created: NOW - 10 * 60_000 });
    fake.accountId = 'acct-2';
    const removed = await removeAll(seederFor('acct-2'));
    expect(removed.status.foundNotDeleted).toBeUndefined();
    expect(removed.outcome).toBe('success');
  });

  it('a second admin cannot adopt: the load by the other admin is still refused and the recovery search stays current-user only', async () => {
    const { fake, store, seederFor } = await interruptedByFirstAdmin();
    leftover(fake);
    fake.accountId = 'acct-2';
    const before = await loadLedger(store);
    const progress = await seederFor('acct-2').loadStep(TARGET);
    expect(progress.outcome).toBe('refused');
    expect(await loadLedger(store)).toEqual(before);
    expect(fake.seedProperties.size).toBe(0);
  });

  it('the consent error from the leftover search passes through unchanged', async () => {
    const { fake, seederFor } = await interruptedByFirstAdmin();
    fake.accountId = 'acct-2';
    const consent = consentError();
    fake.failNext('findBySummary', consent);
    await expect(seederFor('acct-2').removeStep()).rejects.toBe(consent);
  });
});

describe('a consent error during a load', () => {
  it('waits for in-flight ledger writes before the lock is released, and rethrows the same error', async () => {
    let writesInFlight = 0;
    let writesAtRelease = -1;
    class SlowLedgerStore extends MemoryStore {
      override async set<T>(key: string, value: T): Promise<void> {
        if (key !== SEED_LEDGER_KEY) return super.set(key, value);
        writesInFlight += 1;
        await new Promise((resolve) => setTimeout(resolve, 15));
        await super.set(key, value);
        writesInFlight -= 1;
      }
      override async delete(key: string): Promise<void> {
        if (key === SEED_LOCK_KEY) writesAtRelease = writesInFlight;
        return super.delete(key);
      }
    }
    const fake = new InMemoryJiraJsm({
      projects: [
        { key: 'ITS', name: 'IT Support', type: 'service_desk' as const, serviceDeskId: '1' },
        { key: 'PLAT', name: 'Platform', type: 'software' as const },
      ],
      issues: [],
    });
    fake.now = () => NOW;
    fake.accountId = 'acct-1';
    const store = new SlowLedgerStore();
    let n = 0;
    const seeder = createSeeder({ port: fake, store, clock: () => NOW, newId: () => `id-${++n}`, accountId: 'acct-1' });
    const consent = consentError();
    fake.failNext('createRequest', consent);

    await expect(loadAll(seeder)).rejects.toBe(consent);

    expect(writesAtRelease).toBe(0);
    expect(writesInFlight).toBe(0);
    expect(await store.get(SEED_LOCK_KEY)).toBeUndefined();
    // The ledger on disk is whole, so the load can continue after consent is granted.
    expect((await loadAll(seeder)).status.state).toBe('loaded');
  });
});

describe('a picked desk whose request type has gone since the list was saved', () => {
  it('reports that no request type is available instead of the generic invalid-input text', async () => {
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
    const listed = await seeder.status();
    expect(listed.serviceDesks.map((d) => d.id)).toEqual(['1', '2']); // both saved as usable
    fake.desksWithoutRequestType.add('2');

    const progress = await seeder.loadStep({ serviceDeskId: '2', engineeringProjectKey: 'PLAT' });

    expect(progress.done).toBe(true);
    expect(progress.outcome).toBe('refused');
    expect(progress.message).toBe(NO_REQUEST_TYPE);
    expect(fake.writeLog).toHaveLength(0);
    expect(await loadLedger(store)).toBeUndefined();
  });
});

import { describe, expect, it } from 'vitest';
import { InMemoryJiraJsm } from '../../src/adapters/fake/jira-jsm-fake';
import { TransientApiError } from '../../src/ports/jira-jsm';
import { createSeeder, orgItemId } from '../../src/services/seeder/seeder';
import { hashAccount, saveLedger, type SeedLedger } from '../../src/services/seeder/ledger';
import { NO_ENGINEERING_PROJECT, NO_REQUEST_TYPE, NO_SERVICE_PROJECT, REQUIRES_JSM } from '../../src/shared/messages';
import { DESK_ELIGIBILITY_CACHE_KEY, MemoryStore } from '../../src/storage/kv';

function setup(opts: { service?: boolean; software?: boolean; jsm?: boolean } = {}) {
  const fake = new InMemoryJiraJsm({
    jsmAvailable: opts.jsm ?? true,
    projects: [
      ...(opts.service === false ? [] : [{ key: 'ITS', name: 'IT Support', type: 'service_desk' as const, serviceDeskId: '1' }]),
      ...(opts.software === false ? [] : [{ key: 'PLAT', name: 'Platform', type: 'software' as const }]),
    ],
    issues: [],
  });
  const store = new MemoryStore();
  let n = 0;
  const seeder = createSeeder({
    port: fake,
    store,
    clock: () => 1_000,
    newId: () => `id-${++n}`,
    accountId: 'acct-1',
  });
  return { fake, store, seeder };
}

function ledger(over: Partial<SeedLedger> = {}): SeedLedger {
  return {
    version: 1,
    seedId: 'seed-1',
    status: 'loaded',
    loadedByHash: hashAccount('seed-1', 'acct-1'),
    serviceDeskId: '1',
    serviceProjectKey: 'ITS',
    engineeringProjectKey: 'PLAT',
    items: {
      bug: { kind: 'issue', state: 'marked', key: 'PLAT-1', startedAtMs: 1 },
      U1: { kind: 'issue', state: 'done', key: 'ITS-1', startedAtMs: 1 },
      U2: { kind: 'issue', state: 'done', key: 'ITS-2', startedAtMs: 1 },
      [orgItemId('Acme Analytics [demo]')]: { kind: 'organization', state: 'done', orgId: '4', startedAtMs: 1 },
    },
    updatedAtMs: 1,
    ...over,
  };
}

describe('seeder status', () => {
  it('lists eligible service desks and creatable engineering projects with state none', async () => {
    const { seeder } = setup();
    const s = await seeder.status();
    expect(s.jsm).toBe('available');
    expect(s.serviceDesks).toEqual([{ id: '1', projectKey: 'ITS', projectName: 'IT Support' }]);
    expect(s.engineeringProjects).toEqual([{ key: 'PLAT', name: 'Platform' }]);
    expect(s.state).toBe('none');
    expect(s.created).toEqual({ linked: [], unlinked: [], organizations: [] });
    expect(s.blockedReason).toBeUndefined();
  });

  it('AC-41: blocks with the JSM text and calls nothing else when JSM is missing', async () => {
    const { seeder, fake } = setup({ jsm: false });
    const s = await seeder.status();
    expect(s.jsm).toBe('missing');
    expect(s.blockedReason).toBe(REQUIRES_JSM);
    expect(s.serviceDesks).toEqual([]);
    expect(fake.callLog).toEqual(['getJsmStatus']);
  });

  it('AC-39: blocks with the create-a-project text when there is no service desk, and writes nothing', async () => {
    const { seeder, fake } = setup({ service: false });
    const s = await seeder.status();
    expect(s.blockedReason).toBe(NO_SERVICE_PROJECT);
    expect(NO_SERVICE_PROJECT).toBe(
      'Create a service project in Jira Service Management (Projects > Create project > Service management), then reload this page.',
    );
    expect(fake.writeLog).toEqual([]);
  });

  it('blocks with a fixed explanation when no service desk has a usable request type', async () => {
    const { seeder, fake } = setup();
    fake.desksWithoutRequestType.add('1');
    const s = await seeder.status();
    expect(s.blockedReason).toBe(NO_REQUEST_TYPE);
    expect(s.serviceDesks).toEqual([]);
    expect(fake.writeLog).toEqual([]);
  });

  it('keeps only desks that have a usable request type', async () => {
    const { seeder, fake } = setup();
    fake.projects.set('HR', { key: 'HR', name: 'HR Help', type: 'service_desk', serviceDeskId: '2' });
    fake.desksWithoutRequestType.add('2');
    const s = await seeder.status();
    expect(s.serviceDesks.map((d) => d.id)).toEqual(['1']);
    expect(s.blockedReason).toBeUndefined();
  });

  it('blocks when there is no engineering project to create the bug in', async () => {
    const { seeder } = setup({ software: false });
    const s = await seeder.status();
    expect(s.blockedReason).toBe(NO_ENGINEERING_PROJECT);
  });

  it('reports state and created keys from the ledger', async () => {
    const { seeder, store } = setup();
    await saveLedger(store, ledger());
    const s = await seeder.status();
    expect(s.state).toBe('loaded');
    expect(s.created).toEqual({
      bug: 'PLAT-1',
      linked: [],
      unlinked: ['ITS-1', 'ITS-2'],
      organizations: ['Acme Analytics [demo]'],
    });
  });

  it('maps ledger statuses to partial and removing, and passes observed SLA through', async () => {
    const { seeder, store } = setup();
    await saveLedger(store, ledger({ status: 'loading' }));
    expect((await seeder.status()).state).toBe('partial');
    const observedSla = { breached: 1, nearBreach: 0, onTrack: 3, paused: 1, noSla: 1 };
    await saveLedger(store, ledger({ status: 'removing', observedSla }));
    const s = await seeder.status();
    expect(s.state).toBe('removing');
    expect(s.observedSla).toEqual(observedSla);
  });

  it('does not list items without a key (still creating) or unresolved ones', async () => {
    const { seeder, store } = setup();
    await saveLedger(
      store,
      ledger({
        status: 'loading',
        items: {
          bug: { kind: 'issue', state: 'creating', startedAtMs: 1 },
          U1: { kind: 'issue', state: 'unresolved', startedAtMs: 1 },
          U2: { kind: 'issue', state: 'created', key: 'ITS-3', startedAtMs: 1 },
        },
      }),
    );
    const s = await seeder.status();
    expect(s.created).toEqual({ linked: [], unlinked: ['ITS-3'], organizations: [] });
  });

  it('AC-78: a second read reuses the saved desk results and still reports a ledger change', async () => {
    const { seeder, fake, store } = setup();
    await seeder.status();
    expect(fake.callLog.filter((c) => c.startsWith('findRequestType'))).toEqual(['findRequestType:1']);
    expect(await store.get(DESK_ELIGIBILITY_CACHE_KEY)).toEqual({ desks: { '1': { eligible: true, savedAtMs: 1_000 } } });
    await saveLedger(store, ledger());
    const s = await seeder.status();
    expect(fake.callLog.filter((c) => c.startsWith('findRequestType'))).toHaveLength(1);
    expect(s.state).toBe('loaded');
    expect(s.target?.serviceProjectName).toBe('IT Support');
  });

  it('AC-78: an unusable saved value is ignored and the desks are probed again', async () => {
    const { seeder, fake, store } = setup();
    await store.set(DESK_ELIGIBILITY_CACHE_KEY, { desks: { '1': { eligible: 'yes' } } });
    const s = await seeder.status();
    expect(s.serviceDesks.map((d) => d.id)).toEqual(['1']);
    expect(fake.callLog.filter((c) => c.startsWith('findRequestType'))).toHaveLength(1);
  });

  it('propagates port errors to the caller', async () => {
    const { seeder, fake } = setup();
    fake.failNext('listServiceDesks', new TransientApiError());
    await expect(seeder.status()).rejects.toBeInstanceOf(TransientApiError);
  });

});

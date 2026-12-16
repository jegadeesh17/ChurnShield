import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NEEDS_AUTHENTICATION_ERR } from '@forge/api/out/api/errors';
import { InMemoryJiraJsm } from '../../src/adapters/fake/jira-jsm-fake';
import { adminHandler } from '../../src/index';
import { ApiError, TransientApiError } from '../../src/ports/jira-jsm';
import { getSeedStatus, removeStep, seedStep, type AdminDeps, type AdminResult } from '../../src/resolvers/admin';
import { loadLedger } from '../../src/services/seeder/ledger';
import { MESSAGES } from '../../src/shared/messages';
import { MemoryStore } from '../../src/storage/kv';

const NOW = Date.parse('2026-12-15T10:00:00Z');
const TARGET = { serviceDeskId: '1', engineeringProjectKey: 'PLAT' };
const NOT_ADMIN = 'Only Jira administrators can manage demo data.';
const context = { accountId: 'acct-1' };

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
  const deps: AdminDeps = { createPort: () => fake, store, clock: () => NOW, newId: () => `id-${++n}` };
  return { fake, store, deps };
}

let logged: string[];
beforeEach(() => {
  logged = [];
  vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
    logged.push(String(line));
  });
});
afterEach(() => vi.restoreAllMocks());

function consentError(): Error {
  const err = new Error('needs authentication');
  err.name = NEEDS_AUTHENTICATION_ERR;
  return err;
}

function data<T>(result: AdminResult<T>): T {
  if (!result.ok) throw new Error(`expected ok, got ${result.code}`);
  return result.data;
}

describe('admin resolver', () => {
  it('exports the three resolver functions through adminHandler', () => {
    expect(typeof adminHandler).toBe('function');
  });

  it('returns the seed status for an administrator', async () => {
    const { deps } = setup();
    const status = data(await getSeedStatus({ context }, deps));
    expect(status.jsm).toBe('available');
    expect(status.state).toBe('none');
    expect(status.serviceDesks.map((s) => s.id)).toEqual(['1']);
  });

  it('checks ADMINISTER first and does nothing for a non-administrator', async () => {
    const { fake, store, deps } = setup();
    fake.asAdmin = false;
    const results = [
      await getSeedStatus({ context }, deps),
      await seedStep({ context, payload: TARGET }, deps),
      await removeStep({ context }, deps),
    ];
    for (const result of results) {
      expect(result).toEqual({ ok: false, code: 'not-admin', message: NOT_ADMIN });
    }
    expect(fake.callLog).toEqual(['isSiteAdmin', 'isSiteAdmin', 'isSiteAdmin']);
    expect(fake.writeLog).toEqual([]);
    expect(await loadLedger(store)).toBeUndefined();
  });

  it('loads and removes demo data for an administrator', async () => {
    const { fake, deps } = setup();
    let progress = data(await seedStep({ context, payload: TARGET }, deps));
    for (let i = 0; i < 100 && !progress.done; i++) progress = data(await seedStep({ context, payload: TARGET }, deps));
    expect(progress.done).toBe(true);
    expect(progress.status.state).toBe('loaded');
    expect(fake.writeLog.length).toBeGreaterThan(0);
    let removed = data(await removeStep({ context }, deps));
    for (let i = 0; i < 100 && !removed.done; i++) removed = data(await removeStep({ context }, deps));
    expect(removed.done).toBe(true);
    expect(removed.status.state).toBe('none');
  });

  it('accepts a load step with both picks or with neither (ADR-0023)', async () => {
    const { store, deps } = setup();
    const noPicks = data(await seedStep({ context, payload: {} }, deps));
    expect(noPicks.outcome).toBe('refused');
    expect(await loadLedger(store)).toBeUndefined();
    const noPayload = data(await seedStep({ context }, deps));
    expect(noPayload.outcome).toBe('refused');
    const both = data(await seedStep({ context, payload: TARGET }, deps));
    expect(both.outcome).toBe('success');
    expect((await loadLedger(store))?.serviceProjectKey).toBe('ITS');
    // With a ledger recorded, a step with no picks continues it.
    let progress = data(await seedStep({ context, payload: {} }, deps));
    for (let i = 0; i < 100 && !progress.done; i++) progress = data(await seedStep({ context, payload: {} }, deps));
    expect(progress.status.state).toBe('loaded');
    expect(progress.outcome).toBe('success');
  });

  it.each([
    ['only the service desk', { serviceDeskId: '1' }],
    ['only the project key', { engineeringProjectKey: 'PLAT' }],
    ['a non-string service desk', { serviceDeskId: 1, engineeringProjectKey: 'PLAT' }],
    ['a null project key', { serviceDeskId: '1', engineeringProjectKey: null }],
    ['a null service desk alone', { serviceDeskId: null }],
  ])('rejects a load step with %s as invalid input and writes nothing', async (_name, payload) => {
    const { fake, store, deps } = setup();
    const result = await seedStep({ context, payload }, deps);
    expect(result).toEqual({
      ok: false,
      code: 'invalid-input',
      message: `Loading demo data failed. ${MESSAGES['invalid-input']}`,
    });
    expect(fake.writeLog).toEqual([]);
    expect(await loadLedger(store)).toBeUndefined();
  });

  it('takes the account id from the Forge context and ignores one in the payload', async () => {
    const { fake, store, deps } = setup();
    fake.accountId = 'acct-real';
    const forged = { ...TARGET, accountId: 'acct-forged' };
    let progress = data(await seedStep({ context: { accountId: 'acct-real' }, payload: forged }, deps));
    for (let i = 0; i < 100 && !progress.done; i++) {
      progress = data(await seedStep({ context: { accountId: 'acct-real' }, payload: forged }, deps));
    }
    const ledger = await loadLedger(store);
    expect(ledger).toBeDefined();
    const { hashAccount } = await import('../../src/services/seeder/ledger');
    expect(ledger?.loadedByHash).toBe(hashAccount(ledger?.seedId ?? '', 'acct-real'));
    expect(ledger?.loadedByHash).not.toBe(hashAccount(ledger?.seedId ?? '', 'acct-forged'));
  });

  it('returns a fixed error when the Forge context has no account id', async () => {
    const { fake, deps } = setup();
    const result = await getSeedStatus({ context: {}, payload: { accountId: 'acct-forged' } }, deps);
    expect(result).toMatchObject({ ok: false, code: 'unexpected' });
    expect(fake.writeLog).toEqual([]);
  });

  it('rejects a service desk or project that is not in the status lists with a fixed message', async () => {
    const { fake, deps } = setup();
    const badDesk = data(await seedStep({ context, payload: { ...TARGET, serviceDeskId: '999' } }, deps));
    const badProject = data(await seedStep({ context, payload: { ...TARGET, engineeringProjectKey: 'NOPE' } }, deps));
    for (const progress of [badDesk, badProject]) {
      expect(progress.done).toBe(true);
      expect(progress.phase).toBe('invalid');
      expect(progress.message).toBe(MESSAGES['invalid-input']);
    }
    expect(fake.writeLog).toEqual([]);
  });

  it('rejects a payload with a non-string field or only one pick', async () => {
    const { fake, deps } = setup();
    for (const payload of [{ serviceDeskId: 1, engineeringProjectKey: 'PLAT' }, { serviceDeskId: '1' }]) {
      const result = await seedStep({ context, payload }, deps);
      expect(result).toEqual({
        ok: false,
        code: 'invalid-input',
        message: `Loading demo data failed. ${MESSAGES['invalid-input']}`,
      });
    }
    expect(fake.writeLog).toEqual([]);
  });

  it('turns every failure into one fixed message with the operation name, logged once, never echoing Jira text', async () => {
    const secret = 'Jira said: reporter jane.doe@example.com';
    const cases: { error: Error; code: keyof typeof MESSAGES; status?: number }[] = [
      { error: new TransientApiError(secret), code: 'transient' },
      { error: new ApiError(400, secret), code: 'api-error', status: 400 },
      { error: new Error(secret), code: 'unexpected' },
    ];
    for (const c of cases) {
      logged.length = 0;
      const { fake, deps } = setup();
      fake.failNext('getJsmStatus', c.error);
      const result = await getSeedStatus({ context }, deps);
      expect(result).toEqual({
        ok: false,
        code: c.code,
        message: `Reading demo data status failed. ${MESSAGES[c.code]}`,
      });
      expect(JSON.stringify(result)).not.toContain('jane.doe@example.com');
      expect(logged).toHaveLength(1);
      expect(logged[0]).not.toContain('jane.doe@example.com');
      expect(JSON.parse(logged[0])).toEqual({
        event: 'admin.error',
        code: c.code,
        ...(c.status === undefined ? {} : { status: c.status }),
      });
    }
  });

  it('names the load and remove operations in their error messages', async () => {
    const { fake, deps } = setup();
    fake.failNext('getJsmStatus', new TransientApiError('boom'));
    expect(await seedStep({ context, payload: TARGET }, deps)).toMatchObject({
      ok: false,
      message: `Loading demo data failed. ${MESSAGES.transient}`,
    });
    fake.failNext('getJsmStatus', new TransientApiError('boom'));
    expect(await removeStep({ context }, deps)).toMatchObject({
      ok: false,
      message: `Removing demo data failed. ${MESSAGES.transient}`,
    });
  });

  it('AC-66: all three wrappers rethrow the consent error unchanged and do not log it', async () => {
    const operations = [
      (deps: AdminDeps) => getSeedStatus({ context }, deps),
      (deps: AdminDeps) => seedStep({ context, payload: TARGET }, deps),
      (deps: AdminDeps) => removeStep({ context }, deps),
    ];
    for (const operation of operations) {
      logged.length = 0;
      const { fake, deps } = setup();
      const err = consentError();
      fake.failNext('isSiteAdmin', err);
      await expect(operation(deps)).rejects.toBe(err);
      expect(logged).toEqual([]);
    }
  });

  it('AC-66: rethrows the consent error raised after the administrator check', async () => {
    const { fake, deps } = setup();
    const err = consentError();
    fake.failNext('getJsmStatus', err);
    await expect(getSeedStatus({ context }, deps)).rejects.toBe(err);
    expect(logged).toEqual([]);
  });

  it('AC-66: rethrows the consent error when the adapter factory throws it', async () => {
    const { deps } = setup();
    const err = consentError();
    const throwing: AdminDeps = {
      ...deps,
      createPort: () => {
        throw err;
      },
    };
    await expect(getSeedStatus({ context }, throwing)).rejects.toBe(err);
    expect(logged).toEqual([]);
  });

  it('RC-01: an error that only mentions the constant keeps its fixed message', async () => {
    const { fake, deps } = setup();
    fake.failNext('getJsmStatus', new Error('NEEDS_AUTHENTICATION_ERR'));
    const result = await getSeedStatus({ context }, deps);
    expect(result).toEqual({
      ok: false,
      code: 'unexpected',
      message: `Reading demo data status failed. ${MESSAGES.unexpected}`,
    });
  });
});

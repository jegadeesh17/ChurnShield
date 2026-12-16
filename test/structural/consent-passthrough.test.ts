import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NEEDS_AUTHENTICATION_ERR } from '@forge/api/out/api/errors';
import { InMemoryJiraJsm, type FakeData, type FakeIssue } from '../../src/adapters/fake/jira-jsm-fake';
import { runFindCandidates } from '../../src/actions/find-candidates';
import { runGetDraftContext } from '../../src/actions/get-draft-context';
import { runLinkRequests } from '../../src/actions/link-requests';
import { getImpact } from '../../src/resolvers/panel';
import { removeStep, seedStep, type AdminDeps } from '../../src/resolvers/admin';
import { createCandidateService } from '../../src/services/candidate-service';
import { createDraftContextService } from '../../src/services/draft-context-service';
import { createImpactService } from '../../src/services/impact-service';
import { createLinkService } from '../../src/services/link-service';
import { createSeeder } from '../../src/services/seeder/seeder';
import { MemoryStore } from '../../src/storage/kv';
import { BUG_KEY, SCENARIOS } from '../contract/scenarios';
import { catchBlocks, listSourceFiles } from './source-scan';

/** A catch is safe when it calls the consent helper or throws the caught value itself. */
function violation(block: { param: string | null; body: string }): string | null {
  if (block.param === null) return 'catch without a parameter';
  if (block.body.includes('rethrowIfNeedsAuthentication(')) return null;
  if (new RegExp(`\\bthrow\\s+${block.param.replace(/\$/g, '\\$')}\\s*;`).test(block.body)) return null;
  return 'neither rethrows the consent error nor throws the caught error';
}

describe('every catch passes the consent error through (AC-67)', () => {
  it('holds for every catch block in src outside the frontend', () => {
    const problems: string[] = [];
    let seen = 0;
    for (const file of listSourceFiles().filter((f) => !f.path.startsWith('src/frontend/'))) {
      for (const block of catchBlocks(file.code)) {
        seen += 1;
        const reason = violation(block);
        if (reason) problems.push(`${file.path}: ${reason}`);
      }
    }
    expect(seen).toBeGreaterThan(20);
    expect(problems).toEqual([]);
  });

  it('fails a catch that swallows the error', () => {
    const [block] = catchBlocks('try { run(); } catch (err) { log(err); return null; }');
    expect(violation(block)).not.toBeNull();
  });

  it('fails a catch without a parameter', () => {
    const [block] = catchBlocks('try { run(); } catch { throw new Error("x"); }');
    expect(violation(block)).toBe('catch without a parameter');
  });

  it('fails a catch that throws a new mapped error instead of the caught one', () => {
    const [block] = catchBlocks("try { run(); } catch (error) { throw new TransientApiError('x'); }");
    expect(violation(block)).not.toBeNull();
  });

  it('checks each catch block on its own, so one safe catch does not excuse an unsafe neighbour', () => {
    const blocks = catchBlocks('try { a(); } catch (e) { b(); } try { c(); } catch (e) { throw e; }');
    expect(blocks.map(violation)).toEqual([expect.any(String), null]);
  });

  it('accepts the helper call and a rethrow of the parameter', () => {
    const blocks = catchBlocks(
      'try { a(); } catch (err) { rethrowIfNeedsAuthentication(err); return 1; }\n' +
        'try { a(); } catch (error) { if (!(error instanceof X)) throw error; return null; }\n' +
        'try { a(); } catch (e: unknown) { throw e; }',
    );
    expect(blocks).toHaveLength(3);
    expect(blocks.map(violation)).toEqual([null, null, null]);
  });

  it('does not treat a promise .catch(handler) as a catch block, and keeps braces inside strings balanced', () => {
    expect(catchBlocks('p.catch(() => undefined);')).toEqual([]);
    const [block] = catchBlocks('try { a(); } catch (err) { log("}"); throw err; } finally { done(); }');
    expect(violation(block)).toBeNull();
    expect(block.body).toContain('throw err');
    expect(block.body).not.toContain('done');
  });
});

describe('a consent error from a port call passes through each service and its entry point (AC-66)', () => {
  const NOW = Date.UTC(2026, 11, 15, 10, 0, 0);
  const projects: FakeData['projects'] = [
    { key: 'ENG', name: 'Engineering', type: 'software' },
    { key: 'SUP', name: 'Support', type: 'service_desk', serviceDeskId: '1' },
  ];
  const bug: FakeIssue = { key: 'ENG-1', projectKey: 'ENG', summary: 'SSO loop', priorityName: 'Low' };
  const request: FakeIssue = { key: 'SUP-1', projectKey: 'SUP', summary: 'Login loop', description: 'We cannot sign in.' };
  const makePort = () => new InMemoryJiraJsm({ projects, issues: [bug, request], links: [] });

  function consentError(): Error {
    const err = new Error('needs authentication');
    err.name = NEEDS_AUTHENTICATION_ERR;
    return err;
  }

  let log: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it.each(['getJsmStatus', 'getBug', 'getRequests'])('ImpactService.getPanel and the panel resolver: %s', async (method) => {
    const err = consentError();
    const port = new InMemoryJiraJsm(structuredClone(SCENARIOS['three-linked']));
    port.failNext(method, err);
    await expect(createImpactService({ port, clock: () => NOW }).getPanel(BUG_KEY)).rejects.toBe(err);

    const again = new InMemoryJiraJsm(structuredClone(SCENARIOS['three-linked']));
    again.failNext(method, err);
    const context = { extension: { issue: { key: BUG_KEY } } };
    await expect(getImpact({ context }, { createPort: () => again, clock: () => NOW })).rejects.toBe(err);
    expect(log).not.toHaveBeenCalled();
  });

  it('ImpactService.getPanel: consent error from getSla inside the concurrent walk', async () => {
    const err = consentError();
    const port = new InMemoryJiraJsm(structuredClone(SCENARIOS['three-linked']));
    port.failNext('getSla', err);
    await expect(createImpactService({ port, clock: () => NOW }).getPanel(BUG_KEY)).rejects.toBe(err);
    expect(log).not.toHaveBeenCalled();
  });

  it.each(['getJsmStatus', 'getBug', 'listServiceDesks', 'searchRequests'])(
    'CandidateService.find and the find action: %s',
    async (method) => {
      const err = consentError();
      const port = makePort();
      port.failNext(method, err);
      await expect(createCandidateService({ port }).find({ bugKey: 'ENG-1' })).rejects.toBe(err);

      const again = makePort();
      again.failNext(method, err);
      await expect(runFindCandidates({ bugKey: 'ENG-1' }, { createPort: () => again })).rejects.toBe(err);
      expect(log).not.toHaveBeenCalled();
    },
  );

  it.each(['getJsmStatus', 'getBug', 'getRequests', 'createRelatesLink'])(
    'LinkService.link and the link action: %s',
    async (method) => {
      const err = consentError();
      const port = makePort();
      port.failNext(method, err);
      await expect(createLinkService({ port }).link({ bugKey: 'ENG-1', requestKeys: 'SUP-1' })).rejects.toBe(err);

      const again = makePort();
      again.failNext(method, err);
      await expect(
        runLinkRequests({ bugKey: 'ENG-1', requestKeys: 'SUP-1' }, { createPort: () => again }),
      ).rejects.toBe(err);
      expect(log).not.toHaveBeenCalled();
    },
  );

  it.each(['getJsmStatus', 'getBug', 'getDraftFields'])(
    'DraftContextService.get and the draft action: %s',
    async (method) => {
      const err = consentError();
      const port = makePort();
      port.failNext(method, err);
      await expect(createDraftContextService({ port }).get({ bugKey: 'ENG-1' })).rejects.toBe(err);

      const again = makePort();
      again.failNext(method, err);
      await expect(runGetDraftContext({ bugKey: 'ENG-1' }, { createPort: () => again })).rejects.toBe(err);
      expect(log).not.toHaveBeenCalled();
    },
  );

  describe('the demo data seeder and the admin resolver', () => {
    const TARGET = { serviceDeskId: '1', engineeringProjectKey: 'PLAT' };
    const NOW_SEED = Date.parse('2026-12-15T10:00:00Z');

    function setup() {
      const fake = new InMemoryJiraJsm({
        projects: [
          { key: 'ITS', name: 'IT Support', type: 'service_desk' as const, serviceDeskId: '1' },
          { key: 'PLAT', name: 'Platform', type: 'software' as const },
        ],
        issues: [],
      });
      fake.now = () => NOW_SEED;
      fake.accountId = 'acct-1';
      const store = new MemoryStore();
      let n = 0;
      const newId = () => `id-${++n}`;
      const seeder = createSeeder({ port: fake, store, clock: () => NOW_SEED, newId, accountId: 'acct-1' });
      const deps: AdminDeps = { createPort: () => fake, store, clock: () => NOW_SEED, newId };
      return { fake, seeder, deps };
    }

    async function loadAll(seeder: ReturnType<typeof setup>['seeder']): Promise<void> {
      for (let i = 0; i < 100; i++) if ((await seeder.loadStep(TARGET)).done) return;
      throw new Error('load did not finish');
    }

    it.each(['listServiceDesks', 'createOrganization', 'createBug', 'createRequest'])(
      'loadStep rejects with the same object when %s needs consent',
      async (method) => {
        const err = consentError();
        const { fake, seeder } = setup();
        fake.failNext(method, err);
        await expect(loadAll(seeder)).rejects.toBe(err);
      },
    );

    it.each(['setSeedMarkers', 'addPublicComment', 'moveToWaitingForCustomer'])(
      'loadStep rejects with the same object when the shaping call %s needs consent',
      async (method) => {
        const err = consentError();
        const { fake, seeder } = setup();
        fake.failNext(method, err);
        await expect(loadAll(seeder)).rejects.toBe(err);
      },
    );

    it.each(['readSeedEvidence', 'deleteIssue', 'countOrganizationUsers', 'deleteOrganization'])(
      'removeStep rejects with the same object when %s needs consent',
      async (method) => {
        const err = consentError();
        const { fake, seeder } = setup();
        await loadAll(seeder);
        fake.failNext(method, err);
        const removeAll = async (): Promise<void> => {
          for (let i = 0; i < 100; i++) if ((await seeder.removeStep()).done) return;
          throw new Error('removal did not finish');
        };
        await expect(removeAll()).rejects.toBe(err);
      },
    );

    it('the admin resolver lets a consent error from a load or removal step through', async () => {
      const err = consentError();
      const { fake, deps } = setup();
      fake.failNext('createRequest', err);
      const context = { accountId: 'acct-1' };
      let thrown: unknown;
      try {
        for (let i = 0; i < 100; i++) await seedStep({ context, payload: TARGET }, deps);
      } catch (e) {
        thrown = e;
      }
      expect(thrown).toBe(err);

      const second = setup();
      for (let i = 0; i < 100; i++) {
        const step = await seedStep({ context, payload: TARGET }, second.deps);
        if (step.ok && step.data.done) break;
      }
      second.fake.failNext('readSeedEvidence', err);
      let removalError: unknown;
      try {
        for (let i = 0; i < 100; i++) await removeStep({ context }, second.deps);
      } catch (e) {
        removalError = e;
      }
      expect(removalError).toBe(err);
    });
  });
});

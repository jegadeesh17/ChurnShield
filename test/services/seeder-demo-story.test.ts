import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryJiraJsm } from '../../src/adapters/fake/jira-jsm-fake';
import type { SlaSnapshot } from '../../src/domain/impact';
import { NotVisibleError, TransientApiError } from '../../src/ports/jira-jsm';
import { createImpactService } from '../../src/services/impact-service';
import { DATASET } from '../../src/services/seeder/dataset';
import { hashAccount, loadLedger, saveLedger, type SeedLedger } from '../../src/services/seeder/ledger';
import { createSeeder, orgItemId, type SeedProgress, type SeedTarget } from '../../src/services/seeder/seeder';
import { SEED_ALREADY_PRESENT, SEED_REMOVED } from '../../src/shared/messages';
import { MemoryStore } from '../../src/storage/kv';

const TARGET: SeedTarget = { serviceDeskId: '1', engineeringProjectKey: 'PLAT' };
const NOW = Date.parse('2026-12-15T10:00:00Z');
const HOUR = 3_600_000;
const PLANTED = ['U1', 'U2', 'U3', 'U4', 'U5'];
const DISTRACTORS = ['D1', 'D2', 'D3'];

/** The three SLA states an evaluator's project could give every planted request. */
const SLA_MIXES: Record<string, SlaSnapshot> = {
  'all on track': { kind: 'running', breachAtMs: NOW + 23 * HOUR },
  'all near breach': { kind: 'running', breachAtMs: NOW + HOUR },
  'all breached': { kind: 'breached' },
};

function setup() {
  const fake = new InMemoryJiraJsm({
    projects: [
      { key: 'ITS', name: 'IT Support', type: 'service_desk', serviceDeskId: '1' },
      { key: 'PLAT', name: 'Platform', type: 'software' },
    ],
    issues: [],
  });
  fake.now = () => NOW;
  fake.accountId = 'acct-1';
  const store = new MemoryStore();
  let n = 0;
  const seeder = createSeeder({ port: fake, store, clock: () => NOW, newId: () => `id-${++n}`, accountId: 'acct-1' });
  const impact = createImpactService({ port: fake, clock: () => NOW });
  return { fake, store, seeder, impact };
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

async function loaded() {
  const s = setup();
  const progress = await loadAll(s.seeder);
  const ledger = (await loadLedger(s.store)) as SeedLedger;
  const keyOf = (id: string): string => {
    const key = ledger.items[id]?.key;
    if (!key) throw new Error(`no key for ${id}`);
    return key;
  };
  return { ...s, progress, ledger, keyOf, bugKey: keyOf('bug') };
}

function setSla(fake: InMemoryJiraJsm, keys: string[], sla: SlaSnapshot): void {
  for (const key of keys) {
    const issue = fake.issues.get(key);
    if (!issue) throw new Error(`no issue ${key}`);
    issue.sla = sla;
  }
}

async function link(fake: InMemoryJiraJsm, bugKey: string, keys: string[]): Promise<void> {
  for (const key of keys) await fake.createRelatesLink(bugKey, key);
}

async function panelOf(impact: Setup['impact'], bugKey: string) {
  const panel = await impact.getPanel(bugKey);
  if (panel.state !== 'ok') throw new Error(`panel state ${panel.state}`);
  return panel;
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('demo story dataset', () => {
  it('AC-34: holds the bug, five planted matches and three distractors, and nothing else', () => {
    expect(DATASET.map((i) => i.id)).toEqual(['bug', ...PLANTED, ...DISTRACTORS]);
    expect(DATASET.filter((i) => i.role === 'planted-match').map((i) => i.id)).toEqual(PLANTED);
    expect(DATASET.some((i) => i.linked)).toBe(false);
  });

  it('AC-34: gives U1 to U5 the four demo organizations plus one request with none', () => {
    const org = (id: string) => DATASET.find((i) => i.id === id)?.organization;
    expect(org('U1')).toBe('Umbrella Logistics [demo]');
    expect(org('U2')).toBe('Acme Analytics [demo]');
    expect(org('U3')).toBe('Globex Retail [demo]');
    expect(org('U4')).toBeNull();
    expect(org('U5')).toBe('Initech Health [demo]');
    expect(DATASET.find((i) => i.id === 'U5')?.summary).toBe('Session expired and now we cannot sign back in');
  });
});

describe('demo story load', () => {
  it('AC-34: creates exactly 1 bug and 8 requests and no link, and lists their keys', async () => {
    const { fake, progress, ledger } = await loaded();
    const writes = (method: string) => fake.writeLog.filter((w) => w.method === method);
    expect(progress.done).toBe(true);
    expect(progress.status.state).toBe('loaded');
    expect(writes('createBug')).toHaveLength(1);
    expect(writes('createRequest')).toHaveLength(8);
    expect(writes('createRelatesLink')).toEqual([]);
    expect(fake.links).toEqual([]);
    expect(fake.issues.size).toBe(9);

    expect(progress.status.created.bug).toBe('PLAT-1');
    expect(progress.status.created.linked).toEqual([]);
    expect([...progress.status.created.unlinked].sort()).toEqual(
      [...PLANTED, ...DISTRACTORS].map((id) => ledger.items[id]?.key as string).sort(),
    );
    expect(progress.status.created.organizations).toHaveLength(4);
  });

  it('AC-34: the sample bug has priority Low and the requests carry the dataset organizations', async () => {
    const { fake, keyOf, bugKey } = await loaded();
    expect(fake.issues.get(bugKey)?.priorityName).toBe('Low');
    for (const spec of DATASET.filter((i) => i.kind === 'request')) {
      const orgs = fake.issues.get(keyOf(spec.id))?.organizations.map((o) => o.name) ?? [];
      expect(orgs, spec.id).toEqual(spec.organization ? [spec.organization] : []);
    }
  });

  it('keeps no link item in the ledger', async () => {
    const { ledger } = await loaded();
    expect(Object.values(ledger.items).filter((i) => i.kind === 'link')).toEqual([]);
  });

  it('RC-03 / AC-35: a second load reports the data is already present and creates nothing', async () => {
    const { fake, seeder } = await loaded();
    const writes = fake.writeLog.length;
    const keys = [...fake.issues.keys()];
    const again = await seeder.loadStep(TARGET);
    expect(again.done).toBe(true);
    expect(again.outcome).toBe('success');
    expect(again.message).toBe(SEED_ALREADY_PRESENT);
    expect(again.message).toContain('Demo data is already present');
    expect(fake.writeLog).toHaveLength(writes);
    expect([...fake.issues.keys()]).toEqual(keys);
  });

  it('moves only U5 to waiting for customer, adds no comment and records one shaping item', async () => {
    const s = setup();
    s.fake.waitingTransitionKeys.add('ITS-5');
    await loadAll(s.seeder);
    const ledger = (await loadLedger(s.store)) as SeedLedger;
    expect(ledger.items.U5?.key).toBe('ITS-5');
    expect(s.fake.writeLog.filter((w) => w.method === 'moveToWaitingForCustomer').map((w) => w.key)).toEqual(['ITS-5']);
    expect(s.fake.writeLog.filter((w) => w.method === 'addPublicComment')).toEqual([]);
    expect(s.fake.comments).toEqual([]);
    expect(Object.keys(ledger.items).filter((id) => ledger.items[id]?.kind === 'shaping')).toEqual(['shape:waiting:U5']);
    expect(s.fake.issues.get('ITS-5')?.sla).toEqual({ kind: 'paused' });
  });

  it('shaping is best effort: no waiting transition on U5 means no move and a plain loaded state', async () => {
    const { fake, progress, ledger } = await loaded();
    expect(fake.writeLog.filter((w) => w.method === 'moveToWaitingForCustomer')).toEqual([]);
    expect(progress.status.state).toBe('loaded');
    expect(progress.outcome).toBe('success');
    expect(ledger.items['shape:waiting:U5']?.kind).toBe('shaping');
  });
});

describe('panel before and after linking', () => {
  it.each(Object.entries(SLA_MIXES))('AC-38: a freshly loaded bug shows the empty state with no mismatch (%s)', async (_name, sla) => {
    const { fake, impact, bugKey, keyOf } = await loaded();
    setSla(fake, [...PLANTED, ...DISTRACTORS].map(keyOf), sla);
    const panel = await panelOf(impact, bugKey);
    expect(panel.priorityName).toBe('Low');
    expect(panel.impact.openCount).toBe(0);
    expect(panel.impact.rows).toEqual([]);
    expect(panel.impact.level).toBe('None');
    expect(panel.impact.mismatch).toBe(false);
    expect(panel.truncated).toBe(false);
  });

  it.each(Object.entries(SLA_MIXES))('AC-57: after linking U1 to U5 the panel is Critical with a mismatch (%s)', async (_name, sla) => {
    const { fake, impact, bugKey, keyOf } = await loaded();
    const planted = PLANTED.map(keyOf);
    setSla(fake, planted, sla);
    await link(fake, bugKey, planted);
    const { impact: result } = await panelOf(impact, bugKey);
    expect(result.openCount).toBe(5);
    expect(result.distinctOrganizationCount).toBe(4);
    expect(result.noOrganizationCount).toBe(1);
    expect(result.score).toBeGreaterThanOrEqual(13);
    expect(result.level).toBe('Critical');
    expect(result.mismatch).toBe(true);
  });

  it('AC-57: the score is 13 with no SLA points, so the verdict does not depend on SLA configuration', async () => {
    const { fake, impact, bugKey, keyOf } = await loaded();
    const planted = PLANTED.map(keyOf);
    setSla(fake, planted, { kind: 'none' });
    await link(fake, bugKey, planted);
    const { impact: result } = await panelOf(impact, bugKey);
    expect(result.score).toBe(13);
    expect(result.level).toBe('Critical');
  });

  it('AC-57: linking a distractor as well does not change the five-request figures except the count', async () => {
    const { fake, impact, bugKey, keyOf } = await loaded();
    await link(fake, bugKey, [...PLANTED, 'D1'].map(keyOf));
    const { impact: result } = await panelOf(impact, bugKey);
    expect(result.openCount).toBe(6);
    expect(result.level).toBe('Critical');
  });

  describe.each(Object.entries(SLA_MIXES))('AC-58: any four of the five (%s)', (_name, sla) => {
    it.each(PLANTED)('without %s is at least High with a mismatch', async (left) => {
      const { fake, impact, bugKey, keyOf } = await loaded();
      const subset = PLANTED.filter((id) => id !== left).map(keyOf);
      setSla(fake, subset, sla);
      await link(fake, bugKey, subset);
      const { impact: result } = await panelOf(impact, bugKey);
      expect(result.openCount).toBe(4);
      expect(['High', 'Critical']).toContain(result.level);
      expect(result.mismatch).toBe(true);
    });
  });

  it('a single linked request does not reach Critical, so the story needs the agent to find the others', async () => {
    const { fake, impact, bugKey, keyOf } = await loaded();
    setSla(fake, [keyOf('U1')], { kind: 'none' });
    await link(fake, bugKey, [keyOf('U1')]);
    const { impact: result } = await panelOf(impact, bugKey);
    expect(result.level).not.toBe('Critical');
  });
});

describe('observed SLA counts', () => {
  it('AC-61: counts the five planted requests only, whatever the distractors show', async () => {
    const s = setup();
    const create = s.fake.createRequest.bind(s.fake);
    const slaById: Record<string, SlaSnapshot> = {
      U1: { kind: 'running', breachAtMs: NOW + HOUR },
      U2: { kind: 'breached' },
      U3: { kind: 'running', breachAtMs: NOW + 23 * HOUR },
      U4: { kind: 'none' },
      U5: { kind: 'paused' },
      D1: { kind: 'breached' },
      D2: { kind: 'breached' },
      D3: { kind: 'breached' },
    };
    s.fake.createRequest = async (input) => {
      const key = await create(input);
      const spec = DATASET.find((i) => i.summary === input.summary);
      const issue = s.fake.issues.get(key);
      if (spec && issue) issue.sla = slaById[spec.id];
      return key;
    };
    const progress = await loadAll(s.seeder);
    const expected = { breached: 1, nearBreach: 1, onTrack: 1, paused: 1, noSla: 1, notVisible: 0 };
    expect(progress.status.observedSla).toEqual(expected);
    expect((await loadLedger(s.store))?.observedSla).toEqual(expected);
  });

  it('AC-61: observes without the bug being linked to anything and does not link on its own', async () => {
    const { fake } = await loaded();
    expect(fake.writeLog.filter((w) => w.method === 'createRelatesLink')).toEqual([]);
  });

  it('retries the observation on the next step when reading the planted requests fails, without creating again', async () => {
    const s = setup();
    s.fake.failNext('getRequests', new TransientApiError());
    await expect(loadAll(s.seeder)).rejects.toBeInstanceOf(TransientApiError);
    expect((await loadLedger(s.store))?.status).toBe('loading');
    const progress = await loadAll(s.seeder);
    expect(progress.status.observedSla).toBeDefined();
    expect(s.fake.writeLog.filter((w) => w.method === 'createRequest')).toHaveLength(8);
    expect(s.fake.writeLog.filter((w) => w.method === 'createBug')).toHaveLength(1);
  });
});

describe('ImpactService.observeRequests', () => {
  it('AC-61: evaluates the given keys with no priority, so there is never a mismatch', async () => {
    const { fake, impact, keyOf } = await loaded();
    setSla(fake, PLANTED.map(keyOf), { kind: 'breached' });
    const result = await impact.observeRequests(PLANTED.map(keyOf));
    expect(result.openCount).toBe(5);
    expect(result.breachedCount).toBe(5);
    expect(result.mismatch).toBe(false);
    expect(result.priorityRecognised).toBe(false);
    expect(result.impliedLevel).toBeNull();
    expect(result.level).toBe('Critical');
  });

  it('applies no guards: it reads the keys even when no bug exists and JSM status is not consulted', async () => {
    const { fake, impact, keyOf } = await loaded();
    fake.callLog.length = 0;
    await impact.observeRequests([keyOf('U1')]);
    expect(fake.callLog).not.toContain('getJsmStatus');
    expect(fake.callLog).not.toContain('getBug');
  });

  it('returns the empty result for no keys without calling the port', async () => {
    const { fake, impact } = await loaded();
    fake.callLog.length = 0;
    const result = await impact.observeRequests([]);
    expect(result.openCount).toBe(0);
    expect(result.level).toBe('None');
    expect(fake.callLog).toEqual([]);
  });

  it('drops keys that do not exist or cannot be viewed, and keys that are not service requests', async () => {
    const { fake, impact, keyOf, bugKey } = await loaded();
    fake.invisibleKeys.add(keyOf('U2'));
    const result = await impact.observeRequests([keyOf('U1'), keyOf('U2'), 'ITS-9999', bugKey]);
    expect(result.rows.map((r) => r.key)).toEqual([keyOf('U1')]);
  });

  it('keeps a request whose SLA cannot be read and counts it as unavailable, as the panel does', async () => {
    const { fake, impact, keyOf } = await loaded();
    const original = fake.getSla.bind(fake);
    fake.getSla = async (key: string) => {
      if (key === keyOf('U3')) throw new NotVisibleError();
      return original(key);
    };
    const result = await impact.observeRequests(PLANTED.map(keyOf));
    expect(result.openCount).toBe(5);
    expect(result.unavailableSlaCount).toBe(1);
  });

  it('lets a transient failure through so the seeder can retry', async () => {
    const { fake, impact, keyOf } = await loaded();
    fake.failNext('getRequests', new TransientApiError());
    await expect(impact.observeRequests([keyOf('U1')])).rejects.toBeInstanceOf(TransientApiError);
  });
});

describe('removal after the story', () => {
  it('AC-59: deletes the bug, all 8 requests and the links the user made, and nothing else', async () => {
    const { fake, seeder, store, bugKey, keyOf } = await loaded();
    fake.addIssue({ key: 'ITS-500', projectKey: 'ITS', summary: 'Unrelated request', reporterAccountId: 'someone-else' });
    fake.addIssue({ key: 'PLAT-500', projectKey: 'PLAT', summary: 'Unrelated bug', reporterAccountId: 'someone-else' });
    fake.links.push({ from: 'PLAT-500', to: 'ITS-500', type: 'Relates' });
    fake.organizations.set('900', { id: '900', name: 'Existing Customer', userCount: 3 });
    await link(fake, bugKey, PLANTED.map(keyOf));
    expect(fake.links).toHaveLength(6);

    const progress = await removeAll(seeder);
    expect(progress.message).toBe(SEED_REMOVED);
    expect(progress.status.state).toBe('none');
    expect(progress.status.foundNotDeleted).toBeUndefined();
    expect([...fake.issues.keys()].sort()).toEqual(['ITS-500', 'PLAT-500']);
    expect(fake.links).toEqual([{ from: 'PLAT-500', to: 'ITS-500', type: 'Relates' }]);
    expect([...fake.organizations.keys()]).toEqual(['900']);
    expect(fake.writeLog.filter((w) => w.method === 'deleteIssue')).toHaveLength(9);
    expect(await loadLedger(store)).toBeUndefined();
  });

  it('removes a freshly loaded story with no links to delete', async () => {
    const { fake, seeder } = await loaded();
    const progress = await removeAll(seeder);
    expect(progress.message).toBe(SEED_REMOVED);
    expect(fake.issues.size).toBe(0);
    expect(fake.organizations.size).toBe(0);
  });

  it('removes a partial link set (two planted matches linked) the same way', async () => {
    const { fake, seeder, bugKey, keyOf } = await loaded();
    await link(fake, bugKey, [keyOf('U1'), keyOf('U4')]);
    await removeAll(seeder);
    expect(fake.issues.size).toBe(0);
    expect(fake.links).toEqual([]);
  });

  it('can load again after removal and gets the same nothing-linked start', async () => {
    const { fake, seeder, impact, bugKey, keyOf } = await loaded();
    await link(fake, bugKey, PLANTED.map(keyOf));
    await removeAll(seeder);
    const again = await loadAll(seeder);
    expect(again.message).not.toBe(SEED_ALREADY_PRESENT);
    expect(fake.issues.size).toBe(9);
    expect(fake.links).toEqual([]);
    const panel = await panelOf(impact, again.status.created.bug as string);
    expect(panel.impact.openCount).toBe(0);
  });
});

describe('a ledger written by the earlier dataset', () => {
  /** Item ids and shapes the earlier dataset recorded: six linked requests, four unlinked matches, three distractors. */
  const LEGACY_ISSUES: { id: string; kind: 'bug' | 'request'; organization: string | null }[] = [
    { id: 'bug', kind: 'bug', organization: null },
    { id: 'L1', kind: 'request', organization: 'Acme Analytics [demo]' },
    { id: 'L2', kind: 'request', organization: 'Globex Retail [demo]' },
    { id: 'L3', kind: 'request', organization: 'Acme Analytics [demo]' },
    { id: 'L4', kind: 'request', organization: 'Initech Health [demo]' },
    { id: 'L5', kind: 'request', organization: null },
    { id: 'L6', kind: 'request', organization: 'Globex Retail [demo]' },
    { id: 'U1', kind: 'request', organization: 'Umbrella Logistics [demo]' },
    { id: 'U2', kind: 'request', organization: 'Acme Analytics [demo]' },
    { id: 'U3', kind: 'request', organization: 'Globex Retail [demo]' },
    { id: 'U4', kind: 'request', organization: null },
    { id: 'D1', kind: 'request', organization: 'Initech Health [demo]' },
    { id: 'D2', kind: 'request', organization: 'Umbrella Logistics [demo]' },
    { id: 'D3', kind: 'request', organization: null },
  ];

  async function legacyLoad() {
    const s = setup();
    const orgNames = [...new Set(LEGACY_ISSUES.map((i) => i.organization).filter((o): o is string => o !== null))];
    const items: SeedLedger['items'] = {};
    const orgIds = new Map<string, string>();
    for (const name of orgNames) {
      const org = await s.fake.createOrganization(name, '1');
      orgIds.set(name, org.id);
      items[orgItemId(name)] = { kind: 'organization', state: 'created', orgId: org.id, createdByUs: true, startedAtMs: NOW };
    }
    const seedId = 'legacy-seed';
    const keys = new Map<string, string>();
    for (const spec of LEGACY_ISSUES) {
      const key =
        spec.kind === 'bug'
          ? await s.fake.createBug({ projectKey: 'PLAT', issueTypeId: '10', summary: `legacy ${spec.id}`, description: '', priority: { id: '4', name: 'Low' } })
          : await s.fake.createRequest({ serviceDeskId: '1', requestTypeId: '1', summary: `legacy ${spec.id}`, description: '' });
      const organizationId = spec.organization ? orgIds.get(spec.organization) : undefined;
      await s.fake.setSeedMarkers(key, { seedId, itemId: spec.id, ...(organizationId ? { organizationId } : {}) });
      keys.set(spec.id, key);
      items[spec.id] = { kind: 'issue', state: 'marked', key, startedAtMs: NOW };
    }
    const bugKey = keys.get('bug') as string;
    for (const id of ['L1', 'L2', 'L3', 'L4', 'L5', 'L6']) {
      await s.fake.createRelatesLink(bugKey, keys.get(id) as string);
      items[`link:${id}`] = { kind: 'link', state: 'done', startedAtMs: NOW };
    }
    items['shape:comment:L6'] = { kind: 'shaping', state: 'done', startedAtMs: NOW };
    items['shape:waiting:L4'] = { kind: 'shaping', state: 'done', startedAtMs: NOW };
    const ledger: SeedLedger = {
      version: 1,
      seedId,
      status: 'loaded',
      loadedByHash: hashAccount(seedId, 'acct-1'),
      serviceDeskId: '1',
      serviceProjectKey: 'ITS',
      engineeringProjectKey: 'PLAT',
      items,
      updatedAtMs: NOW,
    };
    await saveLedger(s.store, ledger);
    return { ...s, ledger, keys };
  }

  it('AC-59: removes every recorded issue, link and organization and then forgets the ledger', async () => {
    const { fake, seeder, store } = await legacyLoad();
    expect(fake.issues.size).toBe(14);
    expect(fake.links).toHaveLength(6);
    const progress = await removeAll(seeder);
    expect(progress.message).toBe(SEED_REMOVED);
    expect(progress.status.foundNotDeleted).toBeUndefined();
    expect(fake.issues.size).toBe(0);
    expect(fake.links).toEqual([]);
    expect(fake.organizations.size).toBe(0);
    expect(await loadLedger(store)).toBeUndefined();
  });

  it('marks and then deletes a recorded legacy request that was created but not yet marked', async () => {
    const { fake, seeder, store, ledger, keys } = await legacyLoad();
    const key = keys.get('L2') as string;
    fake.labels.delete(key);
    fake.seedProperties.delete(key);
    await saveLedger(store, { ...ledger, items: { ...ledger.items, L2: { ...ledger.items.L2, state: 'created' } } });
    const progress = await removeAll(seeder);
    expect(progress.message).toBe(SEED_REMOVED);
    expect(fake.issues.has(key)).toBe(false);
  });

  it('lists every recorded legacy key in the status without failing', async () => {
    const { seeder } = await legacyLoad();
    const status = await seeder.status();
    expect(status.state).toBe('loaded');
    expect(status.created.bug).toBeDefined();
    expect(status.created.linked.length + status.created.unlinked.length).toBe(13);
  });

  it('does not delete an unrelated issue that was linked to the legacy bug by someone else', async () => {
    const { fake, seeder, keys } = await legacyLoad();
    fake.addIssue({ key: 'ITS-500', projectKey: 'ITS', summary: 'Unrelated request', reporterAccountId: 'someone-else' });
    fake.links.push({ from: keys.get('bug') as string, to: 'ITS-500', type: 'Relates' });
    await removeAll(seeder);
    expect([...fake.issues.keys()]).toEqual(['ITS-500']);
  });
});

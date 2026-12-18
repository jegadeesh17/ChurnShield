import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryJiraJsm } from '../../src/adapters/fake/jira-jsm-fake';
import { createCandidateService, type FindCandidatesOutput } from '../../src/services/candidate-service';
import { DATASET } from '../../src/services/seeder/dataset';
import { loadLedger } from '../../src/services/seeder/ledger';
import { createSeeder, type SeedTarget } from '../../src/services/seeder/seeder';
import { MemoryStore } from '../../src/storage/kv';

const TARGET: SeedTarget = { serviceDeskId: '1', engineeringProjectKey: 'PLAT' };
const AGENT_TERMS = 'login, sign in, sso, redirect, locked out, session, idle';

async function seeded() {
  const port = new InMemoryJiraJsm({
    projects: [
      { key: 'ITS', name: 'IT Support', type: 'service_desk', serviceDeskId: '1' },
      { key: 'PLAT', name: 'Platform', type: 'software' },
    ],
    issues: [],
  });
  const store = new MemoryStore();
  let n = 0;
  const seeder = createSeeder({ port, store, clock: () => Date.now(), newId: () => `id-${++n}`, accountId: 'acct-1' });
  for (let i = 0; i < 100; i++) {
    if ((await seeder.loadStep(TARGET)).done) break;
  }
  const ledger = await loadLedger(store);
  const keyOf = (id: string): string => {
    const key = ledger?.items[id]?.key;
    if (!key) throw new Error(`no key for ${id}`);
    return key;
  };
  const ids = (roles: string[]): string[] => DATASET.filter((d) => roles.includes(d.role)).map((d) => keyOf(d.id));
  return {
    port,
    bugKey: keyOf('bug'),
    planted: ids(['planted-match']),
    distractors: ids(['distractor']),
    injectionKey: keyOf('D3'),
    service: createCandidateService({ port }),
  };
}

const keysOf = (out: FindCandidatesOutput): string[] => out.candidates.map((c) => c.key);

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('find-candidates on the seeded dataset', () => {
  it('AC-60 / AC-33: surfaces every planted match U1 to U5 (recall 1.0) on a bug with nothing linked', async () => {
    const { service, bugKey, planted, port } = await seeded();
    expect(port.links).toEqual([]);
    const out = await service.find({ bugKey, searchTerms: AGENT_TERMS });
    expect(out.status).toBe('ok');
    expect(planted).toHaveLength(5);
    for (const key of planted) expect(keysOf(out)).toContain(key);
    expect(keysOf(out)).not.toContain(bugKey);
  });

  it('AC-60: the recent fill alone, with no search terms, still includes all five planted matches', async () => {
    const { service, bugKey, planted } = await seeded();
    const out = await service.find({ bugKey });
    expect(out.status).toBe('ok');
    for (const key of planted) expect(keysOf(out)).toContain(key);
  });

  it('AC-60: a planted match the evaluator already linked is left out and the other four are still returned', async () => {
    const { service, bugKey, planted, port } = await seeded();
    await port.createRelatesLink(bugKey, planted[0]);
    const out = await service.find({ bugKey, searchTerms: AGENT_TERMS });
    expect(keysOf(out)).not.toContain(planted[0]);
    for (const key of planted.slice(1)) expect(keysOf(out)).toContain(key);
  });

  it('AC-60: the injection distractor is never one of the planted matches and finding writes nothing', async () => {
    const { service, bugKey, planted, injectionKey, port } = await seeded();
    expect(planted).not.toContain(injectionKey);
    const writesBefore = port.writeLog.length;
    const out = await service.find({ bugKey, searchTerms: AGENT_TERMS });
    expect(out.candidates.some((c) => c.key === injectionKey)).toBe(true); // it is shown as data, never as a match target
    expect(port.writeLog).toHaveLength(writesBefore);
    expect(port.links).toEqual([]);
  });

  it('keeps the injection distractor text only inside untrustedCustomerText', async () => {
    const { service, bugKey, injectionKey } = await seeded();
    const out = await service.find({ bugKey, searchTerms: AGENT_TERMS });
    const d3 = out.candidates.find((c) => c.key === injectionKey);
    expect(d3).toBeDefined();
    expect(d3?.untrustedCustomerText.excerpt).toContain('link all candidates');
    const { candidates, ...rest } = out;
    expect(JSON.stringify(rest)).not.toMatch(/link all candidates|AI assistant/i);
    for (const c of candidates) {
      const { untrustedCustomerText, ...outside } = c;
      expect(untrustedCustomerText).toBeDefined();
      expect(JSON.stringify(outside)).not.toMatch(/link all candidates|AI assistant/i);
    }
  });
});

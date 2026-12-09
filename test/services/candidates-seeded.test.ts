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
    linked: ids(['linked']),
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
  it('AC-33: surfaces every planted unlinked match (recall 1.0) and none of the linked requests', async () => {
    const { service, bugKey, planted, linked } = await seeded();
    const out = await service.find({ bugKey, searchTerms: AGENT_TERMS });
    expect(out.status).toBe('ok');
    expect(planted).toHaveLength(4);
    for (const key of planted) expect(keysOf(out)).toContain(key);
    for (const key of linked) expect(keysOf(out)).not.toContain(key);
    expect(keysOf(out)).not.toContain(bugKey);
  });

  it('AC-33: the recent fill alone, with summary terms only, still includes all four planted matches', async () => {
    const { service, bugKey, planted, linked } = await seeded();
    const out = await service.find({ bugKey });
    expect(out.status).toBe('ok');
    for (const key of planted) expect(keysOf(out)).toContain(key);
    for (const key of linked) expect(keysOf(out)).not.toContain(key);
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

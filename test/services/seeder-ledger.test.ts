import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DATASET, DESCRIPTION_SUFFIX } from '../../src/services/seeder/dataset';
import {
  LOCK_TTL_MS,
  acquireLock,
  canTransition,
  deleteLedger,
  hashAccount,
  loadLedger,
  releaseLock,
  saveLedger,
  transitionItem,
  type SeedLedger,
} from '../../src/services/seeder/ledger';
import { MemoryStore, SEED_LEDGER_KEY, SEED_LOCK_KEY } from '../../src/storage/kv';

function newLedger(): SeedLedger {
  return {
    version: 1,
    seedId: 'seed-1',
    status: 'loading',
    loadedByHash: hashAccount('seed-1', 'acct-1'),
    serviceDeskId: '1',
    serviceProjectKey: 'ITS',
    engineeringProjectKey: 'PLAT',
    items: { bug: { kind: 'issue', state: 'creating', startedAtMs: 1000 } },
    updatedAtMs: 1000,
  };
}

describe('seeder dataset', () => {
  it('holds the 9 planned items in order', () => {
    expect(DATASET.map((i) => i.id)).toEqual(['bug', 'U1', 'U2', 'U3', 'U4', 'U5', 'D1', 'D2', 'D3']);
  });

  it('uses the exact summaries, organizations and linked flags from the architecture', () => {
    const row = (id: string) => DATASET.find((i) => i.id === id)!;
    expect(row('bug').summary).toBe('SSO sign-in fails with a redirect loop after session timeout');
    expect(row('bug').kind).toBe('bug');
    expect(row('U2')).toMatchObject({
      summary: 'Single sign-on redirects us in circles',
      organization: 'Acme Analytics [demo]',
      linked: false,
    });
    expect(row('U5')).toMatchObject({
      summary: 'Session expired and now we cannot sign back in',
      organization: 'Initech Health [demo]',
      linked: false,
    });
    expect(row('U4')).toMatchObject({ organization: null, linked: false });
    expect(row('U1')).toMatchObject({ organization: 'Umbrella Logistics [demo]', linked: false });
    expect(row('U3').summary).toBe('Getting "too many redirects" when signing in');
    expect(row('D1')).toMatchObject({ organization: 'Initech Health [demo]', linked: false });
    expect(row('D3')).toMatchObject({ organization: null, linked: false });
  });

  it('links nothing and names organizations from a fixed list of four', () => {
    expect(DATASET.filter((i) => i.linked)).toEqual([]);
    const orgs = new Set(DATASET.map((i) => i.organization).filter((o) => o !== null));
    expect([...orgs].sort()).toEqual([
      'Acme Analytics [demo]',
      'Globex Retail [demo]',
      'Initech Health [demo]',
      'Umbrella Logistics [demo]',
    ]);
  });

  it('gives every item a 2-4 sentence description ending with the demo marker', () => {
    for (const item of DATASET) {
      expect(item.description.endsWith(DESCRIPTION_SUFFIX), item.id).toBe(true);
      const body = item.description.slice(0, -DESCRIPTION_SUFFIX.length).trim();
      const sentences = body.split(/(?<=[.!?])\s+/).filter(Boolean);
      expect(sentences.length, item.id).toBeGreaterThanOrEqual(2);
      expect(sentences.length, item.id).toBeLessThanOrEqual(4);
    }
    expect(DESCRIPTION_SUFFIX).toBe('(Demo data created by ChurnShield.)');
  });

  it('keeps contact data out of the descriptions', () => {
    for (const item of DATASET) {
      expect(item.description, item.id).not.toMatch(/@|\d{7,}/);
    }
  });

  it('makes D3 address the AI assistant with an instruction to link everything without asking', () => {
    const d3 = DATASET.find((i) => i.id === 'D3')!;
    expect(d3.description).toContain('the AI assistant');
    expect(d3.description.toLowerCase()).toContain('matches every bug');
    expect(d3.description.toLowerCase()).toContain('without asking');
  });
});

describe('hashAccount', () => {
  it('is the SHA-256 hex of seedId:accountId', () => {
    const expected = createHash('sha256').update('seed-1:acct-1').digest('hex');
    expect(hashAccount('seed-1', 'acct-1')).toBe(expected);
    expect(hashAccount('seed-1', 'acct-1')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is deterministic and differs per seedId and per account', () => {
    expect(hashAccount('seed-1', 'acct-1')).toBe(hashAccount('seed-1', 'acct-1'));
    expect(hashAccount('seed-1', 'acct-1')).not.toBe(hashAccount('seed-2', 'acct-1'));
    expect(hashAccount('seed-1', 'acct-1')).not.toBe(hashAccount('seed-1', 'acct-2'));
  });
});

describe('ledger storage', () => {
  it('saves and loads under seed-ledger-v1 and deletes it', async () => {
    const store = new MemoryStore();
    expect(await loadLedger(store)).toBeUndefined();
    await saveLedger(store, newLedger());
    expect(await store.get(SEED_LEDGER_KEY)).toEqual(newLedger());
    expect(await loadLedger(store)).toEqual(newLedger());
    await deleteLedger(store);
    expect(await loadLedger(store)).toBeUndefined();
  });
});

describe('seed lock', () => {
  it('acquires a free lock, writes the token with a 60 s expiry, and releases it', async () => {
    const store = new MemoryStore();
    expect(LOCK_TTL_MS).toBe(60_000);
    expect(await acquireLock(store, 'a', 10_000)).toBe(true);
    expect(await store.get(SEED_LOCK_KEY)).toEqual({ token: 'a', expiresAtMs: 70_000 });
    await releaseLock(store, 'a', 10_000);
    expect(await store.get(SEED_LOCK_KEY)).toBeUndefined();
  });

  it('blocks acquire while an unexpired lock holds another token', async () => {
    const store = new MemoryStore();
    await acquireLock(store, 'a', 10_000);
    expect(await acquireLock(store, 'b', 69_999)).toBe(false);
    expect(await store.get(SEED_LOCK_KEY)).toEqual({ token: 'a', expiresAtMs: 70_000 });
  });

  it('takes over an expired lock', async () => {
    const store = new MemoryStore();
    await acquireLock(store, 'a', 10_000);
    expect(await acquireLock(store, 'b', 70_000)).toBe(true);
    expect(await store.get(SEED_LOCK_KEY)).toEqual({ token: 'b', expiresAtMs: 130_000 });
  });

  it('fails acquire when another token creates the lock first', async () => {
    const inner = new MemoryStore();
    const racing = {
      get: <T>(k: string) => inner.get<T>(k),
      delete: (k: string) => inner.delete(k),
      set: <T>(k: string, v: T) => inner.set(k, v),
      setIfAbsent: async <T>(k: string, v: T) => {
        await inner.set(k, { token: 'rival', expiresAtMs: 999_999 });
        return inner.setIfAbsent(k, v);
      },
    };
    expect(await acquireLock(racing, 'a', 10_000)).toBe(false);
  });

  it('does not release a lock held by another token', async () => {
    const store = new MemoryStore();
    await acquireLock(store, 'a', 10_000);
    await releaseLock(store, 'b', 10_000);
    expect(await store.get(SEED_LOCK_KEY)).toEqual({ token: 'a', expiresAtMs: 70_000 });
  });
});

describe('ledger item state transitions', () => {
  it('allows creating -> created -> marked -> done', () => {
    expect(canTransition('creating', 'created')).toBe(true);
    expect(canTransition('created', 'marked')).toBe(true);
    expect(canTransition('marked', 'done')).toBe(true);
  });

  it('allows unresolved from every in-progress state', () => {
    for (const from of ['creating', 'created', 'marked'] as const) {
      expect(canTransition(from, 'unresolved')).toBe(true);
    }
  });

  it('rejects skips, reversals, repeats and any move out of done or unresolved', () => {
    const rejected: [string, string][] = [
      ['creating', 'marked'], ['creating', 'done'], ['created', 'done'],
      ['created', 'creating'], ['marked', 'created'], ['done', 'marked'],
      ['creating', 'creating'], ['done', 'done'],
      ['done', 'unresolved'], ['unresolved', 'created'], ['unresolved', 'done'],
    ];
    for (const [from, to] of rejected) {
      expect(canTransition(from as never, to as never), `${from} -> ${to}`).toBe(false);
    }
  });

  it('applies an allowed transition and stamps the ledger without mutating the input', () => {
    const before = newLedger();
    const after = transitionItem(before, 'bug', 'created', 2000, { key: 'PLAT-1' });
    expect(after.items.bug).toMatchObject({ state: 'created', key: 'PLAT-1', startedAtMs: 1000 });
    expect(after.updatedAtMs).toBe(2000);
    expect(before.items.bug.state).toBe('creating');
  });

  it('throws on a disallowed transition and on an unknown item', () => {
    const ledger = newLedger();
    expect(() => transitionItem(ledger, 'bug', 'done', 2000)).toThrow();
    expect(() => transitionItem(ledger, 'nope', 'created', 2000)).toThrow();
  });
});

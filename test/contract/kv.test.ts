import { describe, expect, it, vi } from 'vitest';
import { runKvContract } from './kv.contract';

const backing = new Map<string, unknown>();
const setCalls: { key: string; options: unknown }[] = [];
const failures: { setError?: Error; getError?: Error } = {};

vi.mock('@forge/kvs', () => ({
  kvs: {
    get: async (key: string) => {
      if (failures.getError) throw failures.getError;
      return backing.get(key);
    },
    set: async (key: string, value: unknown, options?: { keyPolicy?: string }) => {
      setCalls.push({ key, options });
      if (failures.setError) throw failures.setError;
      if (options?.keyPolicy === 'FAIL_IF_EXISTS' && backing.has(key)) throw new Error('key already exists');
      backing.set(key, structuredClone(value));
    },
    delete: async (key: string) => {
      backing.delete(key);
    },
  },
}));

import {
  ForgeKvsStore,
  MemoryStore,
  ORG_FIELD_CACHE_KEY,
  SEED_LEDGER_KEY,
  SEED_LOCK_CLAIM_PREFIX,
  SEED_LOCK_KEY,
} from '../../src/storage/kv';

runKvContract('MemoryStore', () => new MemoryStore());
runKvContract('ForgeKvsStore (mocked kvs)', () => {
  backing.clear();
  setCalls.length = 0;
  delete failures.setError;
  delete failures.getError;
  return new ForgeKvsStore();
});

describe('storage keys', () => {
  it('uses only the documented keys', () => {
    expect([SEED_LEDGER_KEY, SEED_LOCK_KEY, SEED_LOCK_CLAIM_PREFIX, ORG_FIELD_CACHE_KEY]).toEqual([
      'seed-ledger-v1',
      'seed-lock',
      'seed-lock-claim-',
      'cache-org-field-id',
    ]);
  });

  it('MemoryStore returns copies, not shared references', async () => {
    const s = new MemoryStore();
    const v = { n: 1 };
    await s.set('k', v);
    v.n = 2;
    expect(await s.get('k')).toEqual({ n: 1 });
  });
});

describe('ForgeKvsStore setIfAbsent (mocked kvs)', () => {
  const fresh = (): ForgeKvsStore => {
    backing.clear();
    setCalls.length = 0;
    delete failures.setError;
    delete failures.getError;
    return new ForgeKvsStore();
  };

  it('passes the create-only policy and no ttl when none is given', async () => {
    await fresh().setIfAbsent('k', 'v');
    expect(setCalls).toEqual([{ key: 'k', options: { keyPolicy: 'FAIL_IF_EXISTS' } }]);
  });

  it('passes the ttl in the shape kvs expects', async () => {
    await fresh().setIfAbsent('k', 'v', { ttlSeconds: 3600 });
    expect(setCalls[0]?.options).toEqual({ keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: 3600, unit: 'SECONDS' } });
  });

  it('set passes a ttl only when one is given', async () => {
    const s = fresh();
    await s.set('a', 1);
    await s.set('b', 2, { ttlSeconds: 60 });
    expect(setCalls[0]?.options).toBeUndefined();
    expect(setCalls[1]?.options).toEqual({ ttl: { value: 60, unit: 'SECONDS' } });
  });

  it('treats a failed create as success when the stored value is identical', async () => {
    const s = fresh();
    backing.set('k', { token: 'a', expiresAtMs: 5 });
    expect(await s.setIfAbsent('k', { expiresAtMs: 5, token: 'a' })).toBe(true);
  });

  it('rethrows the original error when the create fails and the key is absent', async () => {
    const s = fresh();
    failures.setError = new Error('platform down');
    await expect(s.setIfAbsent('k', 'v')).rejects.toThrow('platform down');
  });

  it('propagates an error from the read-back', async () => {
    const s = fresh();
    backing.set('k', 'other');
    failures.getError = new Error('read failed');
    await expect(s.setIfAbsent('k', 'v')).rejects.toThrow('read failed');
  });
});

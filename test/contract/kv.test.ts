import { describe, expect, it, vi } from 'vitest';
import { runKvContract } from './kv.contract';

const backing = new Map<string, unknown>();

vi.mock('@forge/kvs', () => ({
  kvs: {
    get: async (key: string) => backing.get(key),
    set: async (key: string, value: unknown) => {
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
  SEED_LOCK_KEY,
} from '../../src/storage/kv';

runKvContract('MemoryStore', () => new MemoryStore());
runKvContract('ForgeKvsStore (mocked kvs)', () => {
  backing.clear();
  return new ForgeKvsStore();
});

describe('storage keys', () => {
  it('uses only the documented keys', () => {
    expect([SEED_LEDGER_KEY, SEED_LOCK_KEY, ORG_FIELD_CACHE_KEY]).toEqual([
      'seed-ledger-v1',
      'seed-lock',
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

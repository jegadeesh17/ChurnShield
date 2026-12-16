import { kvs } from '@forge/kvs';

/** The only keys the app stores. No customer data is ever stored. */
export const SEED_LEDGER_KEY = 'seed-ledger-v1';
export const SEED_LOCK_KEY = 'seed-lock';
export const ORG_FIELD_CACHE_KEY = 'cache-org-field-id';
/** `{ desks: { [serviceDeskId]: { eligible, savedAtMs } } }`: ids, a flag and a time only. */
export const DESK_ELIGIBILITY_CACHE_KEY = 'cache-desk-eligibility';

export interface KeyValueStore {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
}

export class ForgeKvsStore implements KeyValueStore {
  async get<T>(key: string): Promise<T | undefined> {
    return kvs.get<T>(key);
  }
  async set<T>(key: string, value: T): Promise<void> {
    await kvs.set(key, value);
  }
  async delete(key: string): Promise<void> {
    await kvs.delete(key);
  }
}

export class MemoryStore implements KeyValueStore {
  private readonly data = new Map<string, string>();

  async get<T>(key: string): Promise<T | undefined> {
    const raw = this.data.get(key);
    return raw === undefined ? undefined : (JSON.parse(raw) as T);
  }
  async set<T>(key: string, value: T): Promise<void> {
    this.data.set(key, JSON.stringify(value));
  }
  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }
}

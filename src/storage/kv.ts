import { isDeepStrictEqual } from 'node:util';
import { kvs } from '@forge/kvs';

/** The only keys the app stores. No customer data is ever stored. */
export const SEED_LEDGER_KEY = 'seed-ledger-v1';
export const SEED_LOCK_KEY = 'seed-lock';
export const ORG_FIELD_CACHE_KEY = 'cache-org-field-id';
/** `{ desks: { [serviceDeskId]: { eligible, savedAtMs } } }`: ids, a flag and a time only. */
export const DESK_ELIGIBILITY_CACHE_KEY = 'cache-desk-eligibility';

export const SEED_LOCK_CLAIM_PREFIX = 'seed-lock-claim-';

export interface SetOptions {
  /** Platform cleanup only: correctness never depends on when an expired key disappears. */
  ttlSeconds?: number;
}

export interface KeyValueStore {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T, opts?: SetOptions): Promise<void>;
  /** Creates the key only when it does not exist; true only when this call created it. */
  setIfAbsent<T>(key: string, value: T, opts?: SetOptions): Promise<boolean>;
  delete(key: string): Promise<void>;
}

function ttlOption(opts?: SetOptions): { ttl?: { value: number; unit: 'SECONDS' } } {
  return opts?.ttlSeconds === undefined ? {} : { ttl: { value: opts.ttlSeconds, unit: 'SECONDS' } };
}

export class ForgeKvsStore implements KeyValueStore {
  async get<T>(key: string): Promise<T | undefined> {
    return kvs.get<T>(key);
  }
  async set<T>(key: string, value: T, opts?: SetOptions): Promise<void> {
    if (opts?.ttlSeconds === undefined) await kvs.set(key, value);
    else await kvs.set(key, value, ttlOption(opts));
  }
  /**
   * The create-only write throws when the key exists, and the typings do not name that error, so any failure is
   * settled by reading the key back: our value means the write landed, another value means someone else holds the
   * key, and no value means the failure was real.
   */
  async setIfAbsent<T>(key: string, value: T, opts?: SetOptions): Promise<boolean> {
    try {
      await kvs.set(key, value, { keyPolicy: 'FAIL_IF_EXISTS', ...ttlOption(opts) });
      return true;
    } catch (err) {
      const existing = await kvs.get<T>(key);
      if (existing === undefined) throw err;
      return isDeepStrictEqual(existing, value);
    }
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
  /** The memory store has no clock, so a ttl is accepted and ignored. */
  async set<T>(key: string, value: T): Promise<void> {
    this.data.set(key, JSON.stringify(value));
  }
  /** Check and write run in one synchronous block, so two concurrent callers cannot both create the key. */
  async setIfAbsent<T>(key: string, value: T): Promise<boolean> {
    if (this.data.has(key)) return false;
    this.data.set(key, JSON.stringify(value));
    return true;
  }
  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }
}

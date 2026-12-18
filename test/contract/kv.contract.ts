import { describe, expect, it } from 'vitest';
import type { KeyValueStore } from '../../src/storage/kv';

export function runKvContract(name: string, makeStore: () => KeyValueStore): void {
  describe(`KeyValueStore contract: ${name}`, () => {
    it('returns undefined for a missing key', async () => {
      expect(await makeStore().get('missing')).toBeUndefined();
    });

    it('stores and returns a value', async () => {
      const s = makeStore();
      await s.set('k', { a: 1, b: ['x'] });
      expect(await s.get('k')).toEqual({ a: 1, b: ['x'] });
    });

    it('overwrites an existing value', async () => {
      const s = makeStore();
      await s.set('k', 1);
      await s.set('k', 2);
      expect(await s.get('k')).toBe(2);
    });

    it('deletes a value and tolerates deleting a missing key', async () => {
      const s = makeStore();
      await s.set('k', 'v');
      await s.delete('k');
      expect(await s.get('k')).toBeUndefined();
      await expect(s.delete('k')).resolves.toBeUndefined();
    });

    it('keeps keys independent', async () => {
      const s = makeStore();
      await s.set('a', 1);
      await s.set('b', 2);
      await s.delete('a');
      expect(await s.get('b')).toBe(2);
    });

    it('setIfAbsent writes an absent key and returns true', async () => {
      const s = makeStore();
      expect(await s.setIfAbsent('k', { a: 1 })).toBe(true);
      expect(await s.get('k')).toEqual({ a: 1 });
    });

    it('setIfAbsent returns false for an existing key and leaves its value', async () => {
      const s = makeStore();
      await s.set('k', { owner: 'first' });
      expect(await s.setIfAbsent('k', { owner: 'second' })).toBe(false);
      expect(await s.get('k')).toEqual({ owner: 'first' });
    });

    it('setIfAbsent accepts a ttl and still creates only once', async () => {
      const s = makeStore();
      expect(await s.setIfAbsent('k', 'one', { ttlSeconds: 3600 })).toBe(true);
      expect(await s.setIfAbsent('k', 'two', { ttlSeconds: 3600 })).toBe(false);
      expect(await s.get('k')).toBe('one');
    });

    it('setIfAbsent lets exactly one of two concurrent callers create the key', async () => {
      const s = makeStore();
      const results = await Promise.all([s.setIfAbsent('k', 'a'), s.setIfAbsent('k', 'b')]);
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(await s.get('k')).toBe(results[0] ? 'a' : 'b');
    });

    it('setIfAbsent succeeds again after the key is deleted', async () => {
      const s = makeStore();
      await s.setIfAbsent('k', 'a');
      await s.delete('k');
      expect(await s.setIfAbsent('k', 'b')).toBe(true);
    });
  });
}

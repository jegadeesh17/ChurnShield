import { createHash } from 'node:crypto';
import { SEED_LEDGER_KEY, SEED_LOCK_KEY, type KeyValueStore } from '../../storage/kv';

export const LOCK_TTL_MS = 60_000;

export type LedgerItemKind = 'issue' | 'organization' | 'link' | 'shaping';
export type LedgerItemState = 'creating' | 'created' | 'marked' | 'done' | 'unresolved';

export interface LedgerItem {
  kind: LedgerItemKind;
  state: LedgerItemState;
  key?: string;
  orgId?: string;
  createdByUs?: boolean;
  startedAtMs: number;
}

export interface ObservedSla {
  breached: number;
  nearBreach: number;
  onTrack: number;
  paused: number;
  noSla: number;
  /** Absent in a ledger written before hidden SLAs were counted. */
  notVisible?: number;
}

export interface BugPriority {
  name: string;
  lowEquivalent: boolean;
  /** True once the one edit was started, so a resumed step never repeats it. */
  editTried: boolean;
}

/** Why a load stopped before finishing. The page shows the matching text and disables Load. */
export interface SeedBlocked {
  reason: 'markers-rejected';
}

export interface SeedLedger {
  version: 1;
  seedId: string;
  status: 'loading' | 'loaded' | 'removing';
  /** SHA-256 of `${seedId}:${accountId}` of the loading admin. */
  loadedByHash: string;
  serviceDeskId: string;
  serviceProjectKey: string;
  engineeringProjectKey: string;
  items: Record<string, LedgerItem>;
  observedSla?: ObservedSla;
  /** The sample bug's priority after the read-back and the one edit. Absent in a ledger written before it was recorded. */
  bugPriority?: BugPriority;
  /** Set when the load stopped for good; only Remove can continue. */
  blocked?: SeedBlocked;
  updatedAtMs: number;
}

export interface SeedLock {
  token: string;
  expiresAtMs: number;
}

/** Changing this scheme strands earlier demo data: removal compares reporters by this hash. */
export function hashAccount(seedId: string, accountId: string): string {
  return createHash('sha256').update(`${seedId}:${accountId}`).digest('hex');
}

export function loadLedger(store: KeyValueStore): Promise<SeedLedger | undefined> {
  return store.get<SeedLedger>(SEED_LEDGER_KEY);
}

export function saveLedger(store: KeyValueStore, ledger: SeedLedger): Promise<void> {
  return store.set(SEED_LEDGER_KEY, ledger);
}

export function deleteLedger(store: KeyValueStore): Promise<void> {
  return store.delete(SEED_LEDGER_KEY);
}

/** Writes the lock, then reads it back; true only when our token is the stored one. */
export async function acquireLock(
  store: KeyValueStore,
  token: string,
  nowMs: number,
): Promise<boolean> {
  const held = await store.get<SeedLock>(SEED_LOCK_KEY);
  if (held && held.expiresAtMs > nowMs && held.token !== token) return false;
  await store.set<SeedLock>(SEED_LOCK_KEY, { token, expiresAtMs: nowMs + LOCK_TTL_MS });
  const stored = await store.get<SeedLock>(SEED_LOCK_KEY);
  return stored?.token === token;
}

/** Deletes the lock only when it still carries our token. */
export async function releaseLock(store: KeyValueStore, token: string): Promise<void> {
  const held = await store.get<SeedLock>(SEED_LOCK_KEY);
  if (held?.token === token) await store.delete(SEED_LOCK_KEY);
}

const ALLOWED: Readonly<Record<LedgerItemState, readonly LedgerItemState[]>> = {
  creating: ['created', 'unresolved'],
  created: ['marked', 'unresolved'],
  marked: ['done', 'unresolved'],
  done: [],
  unresolved: [],
};

export function canTransition(from: LedgerItemState, to: LedgerItemState): boolean {
  return ALLOWED[from].includes(to);
}

/** Returns a new ledger with one item moved to `to`; throws on an unknown item or a disallowed move. */
export function transitionItem(
  ledger: SeedLedger,
  itemId: string,
  to: LedgerItemState,
  nowMs: number,
  patch: Partial<Pick<LedgerItem, 'key' | 'orgId' | 'createdByUs'>> = {},
): SeedLedger {
  const current = ledger.items[itemId];
  if (!current) throw new Error(`Unknown ledger item ${itemId}`);
  if (!canTransition(current.state, to)) {
    throw new Error(`Ledger item ${itemId} cannot move from ${current.state} to ${to}`);
  }
  return {
    ...ledger,
    items: { ...ledger.items, [itemId]: { ...current, ...patch, state: to } },
    updatedAtMs: nowMs,
  };
}

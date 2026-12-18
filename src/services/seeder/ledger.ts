import { createHash } from 'node:crypto';
import { LOCK_CLAIM_TTL_SECONDS, LOCK_PLATFORM_TTL_SECONDS, LOCK_RELEASE_MARGIN_MS } from '../../config';
import {
  SEED_LEDGER_KEY,
  SEED_LOCK_CLAIM_PREFIX,
  SEED_LOCK_KEY,
  type KeyValueStore,
} from '../../storage/kv';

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
export type SeedBlocked =
  | { reason: 'markers-rejected' }
  /** A demo organization that exists but is not recorded as created by this installation. `name` is the fictitious demo name. */
  | { reason: 'organization-exists'; name: string };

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

/** At most this many claim keys are tried for one expired lock (n = 0, 1, 2). */
const MAX_CLAIMS = 3;

/** A lock value that is not the expected shape counts as expired, so an old or damaged value cannot block forever. */
function readLock(raw: unknown): SeedLock {
  const v = raw as Partial<SeedLock> | null | undefined;
  return {
    token: typeof v?.token === 'string' ? v.token : 'unknown',
    expiresAtMs: typeof v?.expiresAtMs === 'number' ? v.expiresAtMs : 0,
  };
}

/**
 * Takes the lock with a create-only write (AC-79). An expired lock is taken over only by the step that creates its
 * claim key; a claim whose own holder died has expired too, and the next number is tried (AC-80).
 */
export async function acquireLock(
  store: KeyValueStore,
  token: string,
  nowMs: number,
): Promise<boolean> {
  const mine: SeedLock = { token, expiresAtMs: nowMs + LOCK_TTL_MS };
  // The platform drops the key later than the in-code expiry check, so a step that took the lock over rewrites a key that still exists.
  const lockOptions = { ttlSeconds: LOCK_PLATFORM_TTL_SECONDS };
  // The key can vanish between the failed create and the read (platform expiry), so the create is retried.
  for (let attempt = 0; attempt < 2; attempt++) {
    if (await store.setIfAbsent(SEED_LOCK_KEY, mine, lockOptions)) return true;
    const raw = await store.get<unknown>(SEED_LOCK_KEY);
    if (raw === undefined) continue;
    const held = readLock(raw);
    if (held.token === token) return true;
    if (held.expiresAtMs > nowMs) return false;
    for (let n = 0; n < MAX_CLAIMS; n++) {
      const claimKey = `${SEED_LOCK_CLAIM_PREFIX}${held.token}-${n}`;
      if (await store.setIfAbsent(claimKey, mine, { ttlSeconds: LOCK_CLAIM_TTL_SECONDS })) {
        await store.set(SEED_LOCK_KEY, mine, lockOptions);
        return true;
      }
      const claim = readLock(await store.get<unknown>(claimKey));
      if (claim.token === token) return true;
      if (claim.expiresAtMs > nowMs) return false;
    }
    return false;
  }
  return false;
}

/**
 * Deletes the lock only when it carries our token and at least LOCK_RELEASE_MARGIN_MS remain before it expires;
 * otherwise it is left to expire, because a short margin means the next holder may already be taking it over.
 */
export async function releaseLock(store: KeyValueStore, token: string, nowMs: number): Promise<void> {
  const raw = await store.get<unknown>(SEED_LOCK_KEY);
  if (raw === undefined) return;
  const held = readLock(raw);
  if (held.token === token && held.expiresAtMs - nowMs >= LOCK_RELEASE_MARGIN_MS) {
    await store.delete(SEED_LOCK_KEY);
  }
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

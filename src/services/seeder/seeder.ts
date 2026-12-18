import type { DemoDataPort, OrganizationRef, SeedEvidence } from '../../ports/demo-data';
import {
  ApiError,
  MarkersRejectedError,
  NotVisibleError,
  isNeedsAuthentication,
  rethrowIfNeedsAuthentication,
  type JiraJsmPort,
  type ServiceDesk,
} from '../../ports/jira-jsm';
import { levelForPriority } from '../../domain/impact';
import {
  MESSAGES,
  NO_ENGINEERING_PROJECT,
  NO_REQUEST_TYPE,
  NO_SERVICE_PROJECT,
  REQUIRES_JSM,
  SEED_ALREADY_PRESENT,
  SEED_BUSY,
  SEED_LOADED,
  SEED_LOADED_WITH_UNRESOLVED,
  SEED_MARKERS_REJECTED,
  SEED_NOTHING_TO_REMOVE,
  SEED_NOTHING_TO_REMOVE_FOUND,
  SEED_OTHER_ADMIN,
  SEED_PHASE_MESSAGES,
  SEED_REMOVE_PHASE_MESSAGES,
  SEED_REMOVED,
  SEED_REMOVED_WITH_SKIPPED,
  SEED_REMOVING,
  seedOrganizationExists,
  seedPriorityWarning,
  seedProjectNotVisible,
} from '../../shared/messages';
import { ELIGIBILITY_CACHE_MS, PROBE_CONCURRENCY, SEED_CONCURRENCY, STEP_BUDGET_MS } from '../../config';
import { mapWithConcurrency } from '../../shared/concurrency';
import { logEvent } from '../../shared/log';
import { createImpactService } from '../impact-service';
import { DESK_ELIGIBILITY_CACHE_KEY, type KeyValueStore } from '../../storage/kv';
import { BUG_ITEM_ID, DATASET, ORGANIZATION_NAMES } from './dataset';
import {
  acquireLock,
  deleteLedger,
  hashAccount,
  loadLedger,
  releaseLock,
  saveLedger,
  transitionItem,
  type LedgerItem,
  type LedgerItemKind,
  type LedgerItemState,
  type ObservedSla,
  type SeedBlocked,
  type SeedLedger,
} from './ledger';

export interface SeedTarget {
  serviceDeskId: string;
  engineeringProjectKey: string;
}

/** The projects a recorded load uses; display only. Names fall back to the key when the caller cannot see the project. */
export interface SeedTargetView {
  serviceProjectKey: string;
  serviceProjectName: string;
  engineeringProjectKey: string;
  engineeringProjectName: string;
}

export interface SeedStatusView {
  jsm: 'available' | 'missing';
  serviceDesks: ServiceDesk[];
  engineeringProjects: { key: string; name: string }[];
  state: 'none' | 'partial' | 'loaded' | 'removing';
  created: { bug?: string; linked: string[]; unlinked: string[]; organizations: string[] };
  observedSla?: ObservedSla;
  /** The sample bug's final priority; `lowEquivalent` false means the project would not take Low (AC-69, AC-70). */
  bugPriority?: { name: string; lowEquivalent: boolean };
  blockedReason?: string; // AC-39, AC-41
  /** Issue keys and demo organization names that removal found but could not prove it created, so left unchanged. */
  foundNotDeleted?: string[];
  /** Set whenever `state` is not 'none'. */
  target?: SeedTargetView;
  /** Set with `target`: the caller is the administrator who started the recorded load. */
  startedByYou?: boolean;
}

/** `refused` means the step changed nothing; `warning` means it finished but left items unresolved or skipped. */
export type SeedOutcome = 'success' | 'warning' | 'refused';

export interface SeedProgress {
  done: boolean;
  phase: string;
  message: string;
  outcome: SeedOutcome;
  status: SeedStatusView;
}

export interface SeederDeps {
  port: DemoDataPort & JiraJsmPort;
  store: KeyValueStore;
  clock: () => number;
  newId: () => string;
  /** From the Forge invocation context only, never from client input. */
  accountId: string;
}

export interface Seeder {
  status(): Promise<SeedStatusView>;
  /** The target is ignored when a ledger exists and required when none does. */
  loadStep(target?: SeedTarget): Promise<SeedProgress>;
  removeStep(): Promise<SeedProgress>;
}

const ORG_ITEM_PREFIX = 'org:';

/** Ledger item id of a demo organization. The id carries the name so no customer data is stored. */
export function orgItemId(name: string): string {
  return `${ORG_ITEM_PREFIX}${name}`;
}

const LINKED_IDS: ReadonlySet<string> = new Set(DATASET.filter((i) => i.linked).map((i) => i.id));

const STATE_OF: Readonly<Record<SeedLedger['status'], SeedStatusView['state']>> = {
  loading: 'partial',
  loaded: 'loaded',
  removing: 'removing',
};

function createdFrom(ledger: SeedLedger | undefined): SeedStatusView['created'] {
  const created: SeedStatusView['created'] = { linked: [], unlinked: [], organizations: [] };
  if (!ledger) return created;
  for (const [id, item] of Object.entries(ledger.items)) {
    if (item.state === 'unresolved') continue;
    if (item.kind === 'organization' && id.startsWith(ORG_ITEM_PREFIX) && item.orgId) {
      created.organizations.push(id.slice(ORG_ITEM_PREFIX.length));
    } else if (item.kind === 'issue' && item.key) {
      if (id === BUG_ITEM_ID) created.bug = item.key;
      else if (LINKED_IDS.has(id)) created.linked.push(item.key);
      else created.unlinked.push(item.key);
    }
  }
  return created;
}


interface Lists {
  jsm: SeedStatusView['jsm'];
  serviceDesks: ServiceDesk[];
  engineeringProjects: { key: string; name: string }[];
  blockedReason?: string;
  /** The desk this step checked has no usable request type (the saved list may still have shown it). */
  checkedDeskIneligible?: boolean;
}

interface EligibilityEntry {
  eligible: boolean;
  savedAtMs: number;
}

/** Desks known to hold demo data. `complete` is false when a step checked no desk, so an empty list proves nothing. */
interface EligibleDesks {
  ids: Set<string>;
  complete: boolean;
}

/** Which desk a load or remove step checks, and whether a fresh saved result may stand in for the check. */
interface StepScope {
  deskId: string | undefined;
  reuseFresh: boolean;
}

type LoadPhase = keyof typeof SEED_PHASE_MESSAGES;

/** Thrown inside a step when the site cannot supply what the dataset needs. */
class BlockedError extends Error {}

const BUG_PRIORITY_NAMES = ['Low', 'Lowest', 'Minor', 'Trivial'] as const;
/** Jira's system priorities Low (4) and Lowest (5) keep their ids when a site renames or translates them. */
const BUG_PRIORITY_FALLBACK_IDS = ['4', '5'] as const;
/** Shown when the sample bug has no priority at all. */
const NO_PRIORITY_NAME = 'none';
const linkItemId = (datasetId: string): string => `link:${datasetId}`;
/** How far before an item's recorded start a recovered issue may have been created (clock and index slack). */
const RECOVERY_LOOKBACK_MS = 60_000;

export function createSeeder(d: SeederDeps): Seeder {
  /** Reads the saved eligibility of each desk. A missing, corrupt or unexpected value yields no entries. */
  async function readEligibilityCache(): Promise<Map<string, EligibilityEntry>> {
    const entries = new Map<string, EligibilityEntry>();
    const raw = await d.store.get<unknown>(DESK_ELIGIBILITY_CACHE_KEY);
    if (typeof raw !== 'object' || raw === null) return entries;
    const desks = (raw as { desks?: unknown }).desks;
    if (typeof desks !== 'object' || desks === null || Array.isArray(desks)) return entries;
    for (const [id, entry] of Object.entries(desks)) {
      if (typeof entry !== 'object' || entry === null) continue;
      const { eligible, savedAtMs } = entry as Partial<EligibilityEntry>;
      if (typeof eligible === 'boolean' && typeof savedAtMs === 'number' && Number.isFinite(savedAtMs)) {
        entries.set(id, { eligible, savedAtMs });
      }
    }
    return entries;
  }

  /** A saved entry is reused for less than ELIGIBILITY_CACHE_MS; one dated in the future is not trusted. */
  function isFresh(entry: EligibilityEntry): boolean {
    const age = d.clock() - entry.savedAtMs;
    return age >= 0 && age < ELIGIBILITY_CACHE_MS;
  }

  /** The status read: every desk, reusing fresh saved results and probing the rest three at a time. */
  async function statusEligibility(desks: readonly ServiceDesk[]): Promise<EligibleDesks> {
    const cache = await readEligibilityCache();
    const result = new Map<string, EligibilityEntry>();
    const stale: ServiceDesk[] = [];
    for (const desk of desks) {
      const saved = cache.get(desk.id);
      if (saved && isFresh(saved)) result.set(desk.id, saved);
      else stale.push(desk);
    }
    if (stale.length > 0) {
      const probed = await mapWithConcurrency(stale, PROBE_CONCURRENCY, async (desk) => ({
        id: desk.id,
        eligible: (await d.port.findRequestType(desk.id)) !== null,
      }));
      const savedAtMs = d.clock();
      for (const { id, eligible } of probed) result.set(id, { eligible, savedAtMs });
      // One write per call, holding only the desks listed now.
      await d.store.set(DESK_ELIGIBILITY_CACHE_KEY, { desks: Object.fromEntries(result) });
    }
    return { ids: new Set([...result].filter(([, entry]) => entry.eligible).map(([id]) => id)), complete: true };
  }

  /**
   * A load or remove step: only the chosen or recorded desk is checked, so a site with many desks costs one probe.
   * The other desks are listed from saved results for display only. A load always checks its desk; a removal reuses a
   * fresh saved result.
   */
  async function stepEligibility(desks: readonly ServiceDesk[], scope: StepScope): Promise<EligibleDesks> {
    const cache = await readEligibilityCache();
    const eligible = new Set(desks.filter((desk) => cache.get(desk.id)?.eligible).map((desk) => desk.id));
    const focus = scope.deskId;
    const checked = focus !== undefined && desks.some((desk) => desk.id === focus);
    if (focus !== undefined && checked) {
      const saved = cache.get(focus);
      const ok =
        scope.reuseFresh && saved && isFresh(saved) ? saved.eligible : (await d.port.findRequestType(focus)) !== null;
      if (ok) eligible.add(focus);
      else eligible.delete(focus);
    }
    return { ids: eligible, complete: checked };
  }

  async function readLists(scope?: StepScope): Promise<Lists> {
    if ((await d.port.getJsmStatus()) === 'missing') {
      return { jsm: 'missing', serviceDesks: [], engineeringProjects: [], blockedReason: REQUIRES_JSM };
    }
    const desks = await d.port.listServiceDesks();
    const found = scope ? await stepEligibility(desks, scope) : await statusEligibility(desks);
    const eligible = desks.filter((desk) => found.ids.has(desk.id));
    const engineeringProjects = (await d.port.listCreatableProjects()).map((p) => ({ key: p.key, name: p.name }));
    let blockedReason: string | undefined;
    if (desks.length === 0) blockedReason = NO_SERVICE_PROJECT;
    // A step that checked no desk (no pick, or an unknown one) cannot say the site has no usable request type.
    else if (eligible.length === 0 && found.complete) blockedReason = NO_REQUEST_TYPE;
    else if (engineeringProjects.length === 0) blockedReason = NO_ENGINEERING_PROJECT;
    return {
      jsm: 'available',
      serviceDesks: eligible,
      engineeringProjects,
      ...(blockedReason ? { blockedReason } : {}),
      ...(scope?.deskId !== undefined && found.complete && !found.ids.has(scope.deskId) ? { checkedDeskIneligible: true } : {}),
    };
  }

  function targetOf(lists: Lists, ledger: SeedLedger): SeedTargetView {
    const desk = lists.serviceDesks.find((s) => s.projectKey === ledger.serviceProjectKey);
    const project = lists.engineeringProjects.find((p) => p.key === ledger.engineeringProjectKey);
    return {
      serviceProjectKey: ledger.serviceProjectKey,
      serviceProjectName: desk?.projectName ?? ledger.serviceProjectKey,
      engineeringProjectKey: ledger.engineeringProjectKey,
      engineeringProjectName: project?.name ?? ledger.engineeringProjectKey,
    };
  }

  /** The page text for a load that stopped for good. */
  const blockedText = (blocked: SeedBlocked): string =>
    blocked.reason === 'organization-exists' ? seedOrganizationExists(blocked.name) : SEED_MARKERS_REJECTED;

  function compose(lists: Lists, ledger: SeedLedger | undefined): SeedStatusView {
    // A load that stopped for good keeps Load disabled until the data is removed (AC-75, AC-81).
    const blocked = ledger?.blocked && ledger.status === 'loading' ? ledger.blocked : undefined;
    return {
      ...lists,
      ...(lists.blockedReason === undefined && blocked ? { blockedReason: blockedText(blocked) } : {}),
      ...(blocked?.reason === 'organization-exists' ? { foundNotDeleted: [blocked.name] } : {}),
      state: ledger ? STATE_OF[ledger.status] : 'none',
      created: createdFrom(ledger),
      ...(ledger?.observedSla ? { observedSla: ledger.observedSla } : {}),
      ...(ledger?.bugPriority
        ? { bugPriority: { name: ledger.bugPriority.name, lowEquivalent: ledger.bugPriority.lowEquivalent } }
        : {}),
      ...(ledger ? { target: targetOf(lists, ledger), startedByYou: isLoadingAdmin(ledger) } : {}),
    };
  }

  async function status(): Promise<SeedStatusView> {
    const ledger = await loadLedger(d.store);
    return compose(await readLists(), ledger);
  }

  /** The first project recorded in the ledger that the current user can no longer browse (AC-82). */
  async function hiddenProject(ledger: SeedLedger): Promise<string | undefined> {
    for (const key of [ledger.serviceProjectKey, ledger.engineeringProjectKey]) {
      if (!(await d.port.canBrowseProject(key))) return key;
    }
    return undefined;
  }

  async function loadStep(target?: SeedTarget): Promise<SeedProgress> {
    const startMs = d.clock();
    // The recorded desk wins over the pick, as the ledger wins over the target below.
    const recorded = await loadLedger(d.store);
    const lists = await readLists({ deskId: recorded?.serviceDeskId ?? target?.serviceDeskId, reuseFresh: false });
    const stop = async (phase: string, message: string, outcome: SeedOutcome): Promise<SeedProgress> => ({
      done: true,
      phase,
      message,
      outcome,
      status: compose(lists, await loadLedger(d.store)),
    });
    // Before the guard texts below, so a project the user lost sight of is named instead of reported as missing.
    const hidden = recorded && (await hiddenProject(recorded));
    if (hidden) return stop('project-not-visible', seedProjectNotVisible(hidden), 'refused');
    if (lists.blockedReason) return stop('blocked', lists.blockedReason, 'refused');

    const token = d.newId();
    if (!(await acquireLock(d.store, token, d.clock()))) return stop('busy', SEED_BUSY, 'refused');
    try {
      const existing = await loadLedger(d.store);
      if (existing?.status === 'loaded') return await stop('done', SEED_ALREADY_PRESENT, 'success');
      if (existing?.status === 'removing') return await stop('removing', SEED_REMOVING, 'refused');
      if (existing) {
        // A partial load continues with the targets and the owner recorded in its ledger; the current picks are ignored.
        if (!isLoadingAdmin(existing)) return await stop('other-admin', SEED_OTHER_ADMIN, 'refused');
        if (existing.blocked) return await stop('blocked', blockedText(existing.blocked), 'refused');
        return await runLoad(lists, existing, startMs);
      }
      const desk = target && lists.serviceDesks.find((s) => s.id === target.serviceDeskId);
      const projectKnown = target && lists.engineeringProjects.some((p) => p.key === target.engineeringProjectKey);
      // The picked desk was listed from a stale saved result but has no usable request type now.
      if (target && !desk && lists.checkedDeskIneligible) return await stop('blocked', NO_REQUEST_TYPE, 'refused');
      if (!target || !desk || !projectKnown) return await stop('invalid', MESSAGES['invalid-input'], 'refused');
      const created = newLedger(desk, target.engineeringProjectKey);
      await saveLedger(d.store, created);
      return await runLoad(lists, created, startMs);
    } catch (err) {
      if (err instanceof BlockedError) return await stop('blocked', MESSAGES.blocked, 'refused');
      throw err;
    } finally {
      await releaseLock(d.store, token, d.clock());
    }
  }

  /**
   * Settles every item an interrupted run left in `creating`, saving after each. An organization found by exact name
   * is ours only when it has no customers. An issue is adopted only when it is provably ours: the loading admin, one
   * exact match. Anything else is left alone. When nothing is found, a load creates the organization and a removal
   * forgets it, because the create never landed.
   */
  async function recoverInterrupted(start: SeedLedger, mode: 'load' | 'remove'): Promise<SeedLedger> {
    let ledger = start;
    for (const [id, item] of Object.entries(start.items)) {
      if (item.state !== 'creating') continue;
      if (item.kind === 'organization') {
        const name = id.slice(ORG_ITEM_PREFIX.length);
        const found = await d.port.findOrganizationByName(name);
        if (found) {
          const customers = await d.port.countOrganizationUsers(found.id);
          ledger = transitionItem(ledger, id, 'created', d.clock(), { orgId: found.id, createdByUs: customers === 0 });
        } else if (mode === 'load') {
          const org = await d.port.createOrganization(name, ledger.serviceDeskId);
          ledger = transitionItem(ledger, id, 'created', d.clock(), { orgId: org.id, createdByUs: true });
        } else {
          const items = { ...ledger.items };
          delete items[id];
          ledger = { ...ledger, items, updatedAtMs: d.clock() };
        }
      } else if (item.kind === 'issue') {
        const spec = DATASET.find((i) => i.id === id);
        if (!spec || !isLoadingAdmin(ledger)) {
          ledger = transitionItem(ledger, id, 'unresolved', d.clock());
        } else {
          const projectKey = spec.kind === 'bug' ? ledger.engineeringProjectKey : ledger.serviceProjectKey;
          const matches = await d.port.findBySummary(projectKey, spec.summary, item.startedAtMs - RECOVERY_LOOKBACK_MS);
          ledger =
            matches.length === 1
              ? transitionItem(ledger, id, 'created', d.clock(), { key: matches[0] })
              : transitionItem(ledger, id, 'unresolved', d.clock());
        }
      } else continue;
      await saveLedger(d.store, ledger);
    }
    return ledger;
  }

  /** Whether the current user is the administrator who started the load recorded in `ledger`. */
  const isLoadingAdmin = (ledger: SeedLedger): boolean => hashAccount(ledger.seedId, d.accountId) === ledger.loadedByHash;

  async function runLoad(lists: Lists, start: SeedLedger, startMs: number): Promise<SeedProgress> {
    let ledger: SeedLedger = start;
    const { serviceDeskId, engineeringProjectKey } = start;
    /**
     * Ledger changes are synchronous replacements of `ledger`, so concurrent workers never overwrite each other's
     * items in memory. Saves are queued and each one writes the newest `ledger`, so a slow older write can never
     * land after a newer one. A resolved persist() means the ledger as of the call is stored.
     */
    let saving: Promise<void> = Promise.resolve();
    const persist = (): Promise<void> => {
      const write = saving.then(() => saveLedger(d.store, ledger));
      saving = write.catch(() => undefined);
      return write;
    };
    const overBudget = (): boolean => d.clock() - startMs >= STEP_BUDGET_MS;
    /**
     * Runs `work` on items with a few calls in flight. No new item starts once the budget is spent or one item has
     * failed; started items always finish, and the first failure is rethrown only after every one has settled and
     * every queued ledger save has landed, so the lock is never released while a worker is still writing. A consent
     * error takes the same path and is rethrown as the same object.
     */
    async function runLimited<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<{ complete: boolean; count: number }> {
      const run = {
        count: 0,
        skipped: false,
        failure: undefined as { error: unknown } | undefined,
        consent: undefined as { error: unknown } | undefined,
      };
      await mapWithConcurrency(items, SEED_CONCURRENCY, async (item) => {
        if (run.failure || run.consent || ledger.blocked) return;
        if (overBudget()) {
          run.skipped = true;
          return;
        }
        // Settled here, not thrown: a rejection from a worker would end the whole map while others still write.
        await work(item).then(
          () => {
            run.count++;
          },
          (error: unknown) => {
            if (isNeedsAuthentication(error)) run.consent ??= { error };
            else run.failure ??= { error };
          },
        );
      });
      await saving;
      if (run.consent) throw run.consent.error;
      if (run.failure) throw run.failure.error;
      return { complete: !run.skipped, count: run.count };
    }
    const add = (id: string, kind: LedgerItemKind): void => {
      const item: LedgerItem = { kind, state: 'creating', startedAtMs: d.clock() };
      ledger = { ...ledger, items: { ...ledger.items, [id]: item }, updatedAtMs: d.clock() };
    };
    const move = (id: string, to: LedgerItemState, patch: { key?: string; orgId?: string; createdByUs?: boolean } = {}): void => {
      ledger = transitionItem(ledger, id, to, d.clock(), patch);
    };
    /** An item left in `creating` by an interrupted run needs recovery before the loader may continue. */
    const assertSettled = (id: string): void => {
      if (ledger.items[id]?.state === 'creating') throw new Error('An interrupted item needs recovery');
    };
    const keyOf = (id: string): string => {
      const key = ledger.items[id]?.key;
      if (!key) throw new Error('Ledger item has no key');
      return key;
    };

    type PhaseResult = { complete: boolean; count: number };
    const isUnresolved = (id: string): boolean => ledger.items[id]?.state === 'unresolved';

    async function organizations(): Promise<PhaseResult> {
      let count = 0;
      for (const name of ORGANIZATION_NAMES) {
        const id = orgItemId(name);
        if (ledger.items[id]) {
          assertSettled(id);
          continue;
        }
        if (overBudget()) return { complete: false, count };
        // An organization with this name that the ledger has no item for is not ours: never use it, never delete it
        // (AC-81). The item is recorded as `creating` only after this check, so a later recovery can trust the name.
        if (await d.port.findOrganizationByName(name)) {
          ledger = { ...ledger, blocked: { reason: 'organization-exists', name }, updatedAtMs: d.clock() };
          await persist();
          return { complete: false, count };
        }
        add(id, 'organization');
        await persist();
        const org = await d.port.createOrganization(name, serviceDeskId);
        move(id, 'created', { orgId: org.id, createdByUs: true });
        await persist();
        count++;
      }
      return { complete: true, count };
    }

    async function bug(): Promise<PhaseResult> {
      const spec = DATASET.find((i) => i.id === BUG_ITEM_ID);
      if (!spec) throw new Error('Dataset has no bug');
      if (ledger.items[spec.id]) {
        assertSettled(spec.id);
        const existing = ledger.items[spec.id];
        if (existing.state === 'unresolved' || !existing.key || ledger.bugPriority?.lowEquivalent) {
          return { complete: true, count: 0 };
        }
        if (overBudget()) return { complete: false, count: 0 };
        await settlePriority(existing.key);
        return { complete: true, count: 0 };
      }
      if (overBudget()) return { complete: false, count: 0 };
      const issueType = await d.port.findBugIssueType(engineeringProjectKey);
      if (!issueType) throw new BlockedError();
      const priority = await d.port.findPriority(BUG_PRIORITY_NAMES, BUG_PRIORITY_FALLBACK_IDS);
      add(spec.id, 'issue');
      await persist();
      const key = await d.port.createBug({
        projectKey: engineeringProjectKey,
        issueTypeId: issueType.id,
        summary: spec.summary,
        description: spec.description,
        priority,
      });
      move(spec.id, 'created', { key });
      await persist();
      await settlePriority(key);
      return { complete: true, count: 1 };
    }

    /** Reads the sample bug's priority back as the user and records it with its Low-equivalence. */
    async function readBugPriority(bugKey: string): Promise<{ name: string; lowEquivalent: boolean }> {
      const bug = await d.port.getBug(bugKey);
      const name = bug.priorityName ?? NO_PRIORITY_NAME;
      return { name, lowEquivalent: levelForPriority(bug.priorityName, bug.priorityId) === 'Low' };
    }

    /**
     * Reads the sample bug's priority back; when it is not Low-equivalent, tries one edit to Low and reads back again.
     * `editTried` is saved before the edit, so a step that stops anywhere afterwards only repeats the read-back.
     * The edit touches only the ledger's own sample bug. A rejected edit is not an error: loading continues.
     */
    async function settlePriority(bugKey: string): Promise<void> {
      let editTried = ledger.bugPriority?.editTried ?? false;
      let seen = await readBugPriority(bugKey);
      if (!seen.lowEquivalent && !editTried) {
        editTried = true;
        ledger = { ...ledger, bugPriority: { ...seen, editTried }, updatedAtMs: d.clock() };
        await persist();
        const low = await d.port.findPriority(BUG_PRIORITY_NAMES, BUG_PRIORITY_FALLBACK_IDS);
        if (low !== null) {
          try {
            await d.port.setPriority(bugKey, low.id);
          } catch (error) {
            rethrowIfNeedsAuthentication(error);
            if (!(error instanceof ApiError || error instanceof NotVisibleError)) throw error;
          }
          seen = await readBugPriority(bugKey);
        }
      }
      ledger = { ...ledger, bugPriority: { ...seen, editTried }, updatedAtMs: d.clock() };
      await persist();
    }

    async function requests(): Promise<PhaseResult> {
      const specs = DATASET.filter((spec) => spec.kind === 'request');
      for (const spec of specs) if (ledger.items[spec.id]) assertSettled(spec.id);
      const pending = specs.filter((spec) => !ledger.items[spec.id]);
      if (pending.length === 0) return { complete: true, count: 0 };
      if (overBudget()) return { complete: false, count: 0 };
      const requestTypeId = await d.port.findRequestType(serviceDeskId);
      if (!requestTypeId) throw new BlockedError();
      return runLimited(pending, async (spec) => {
        add(spec.id, 'issue');
        await persist();
        const key = await d.port.createRequest({
          serviceDeskId,
          requestTypeId,
          summary: spec.summary,
          description: spec.description,
        });
        move(spec.id, 'created', { key });
        await persist();
      });
    }

    async function markers(): Promise<PhaseResult> {
      const pending = DATASET.filter((spec) => ledger.items[spec.id]?.state === 'created');
      let rejected = 0;
      const run = await runLimited(pending, async (spec) => {
        const organizationId = spec.organization ? ledger.items[orgItemId(spec.organization)]?.orgId : undefined;
        if (spec.organization && !organizationId) throw new Error('Ledger organization has no id');
        try {
          await d.port.setSeedMarkers(keyOf(spec.id), {
            seedId: ledger.seedId,
            itemId: spec.id,
            ...(organizationId ? { organizationId } : {}),
          });
        } catch (error) {
          rethrowIfNeedsAuthentication(error);
          if (!(error instanceof MarkersRejectedError)) throw error;
          // The property is set and the rest was rejected: the item stays `created`, and the load stops (AC-75).
          rejected++;
          ledger = { ...ledger, blocked: { reason: 'markers-rejected' }, updatedAtMs: d.clock() };
          await persist();
          return;
        }
        move(spec.id, 'marked');
        await persist();
      });
      return { complete: run.complete, count: run.count - rejected };
    }

    async function links(): Promise<PhaseResult> {
      if (isUnresolved(BUG_ITEM_ID)) return { complete: true, count: 0 };
      const bugKey = keyOf(BUG_ITEM_ID);
      const pending = DATASET.filter(
        (spec) => spec.linked && ledger.items[linkItemId(spec.id)]?.state !== 'done' && !isUnresolved(spec.id),
      );
      if (pending.length === 0) return { complete: true, count: 0 };
      if (overBudget()) return { complete: false, count: 0 };
      const bugLinks = new Set((await d.port.getBug(bugKey)).linkedIssueKeys);
      return runLimited(pending, async (spec) => {
        const id = linkItemId(spec.id);
        const requestKey = keyOf(spec.id);
        if (!ledger.items[id]) {
          add(id, 'link');
          await persist();
        }
        if (!bugLinks.has(requestKey)) {
          await d.port.createRelatesLink(bugKey, requestKey);
          bugLinks.add(requestKey);
        }
        move(id, 'created');
        move(id, 'marked');
        move(id, 'done');
        await persist();
      });
    }

    /** Best effort: moves U5 to "Waiting for customer" so one SLA clock pauses. A failure is recorded and never fails the load. */
    async function shaping(): Promise<PhaseResult> {
      const steps: { id: string; targetId: string; run: (key: string) => Promise<unknown> }[] = [
        { id: 'shape:waiting:U5', targetId: 'U5', run: (key) => d.port.moveToWaitingForCustomer(key) },
      ];
      let count = 0;
      for (const step of steps) {
        const existing = ledger.items[step.id];
        if (existing) {
          if (existing.state === 'creating') {
            // An interrupted call may or may not have landed; never repeat it.
            move(step.id, 'unresolved');
            await persist();
          }
          continue;
        }
        const target = ledger.items[step.targetId];
        if (!target?.key || target.state === 'unresolved') continue;
        if (overBudget()) return { complete: false, count };
        add(step.id, 'shaping');
        await persist();
        try {
          await step.run(target.key);
          move(step.id, 'created');
          move(step.id, 'marked');
          move(step.id, 'done');
          count++;
        } catch (error) {
          rethrowIfNeedsAuthentication(error);
          move(step.id, 'unresolved');
        }
        await persist();
      }
      return { complete: true, count };
    }

    /** Reads the five planted requests as the user and stores the SLA states they show. Nothing is linked at load. */
    async function observe(): Promise<PhaseResult> {
      if (ledger.observedSla) return { complete: true, count: 0 };
      const keys = DATASET.filter((spec) => spec.role === 'planted-match').flatMap((spec) => {
        const item = ledger.items[spec.id];
        return item?.key && item.state !== 'unresolved' ? [item.key] : [];
      });
      if (keys.length === 0) return { complete: true, count: 0 };
      const impact = await createImpactService({ port: d.port, clock: d.clock }).observeRequests(keys);
      ledger = {
        ...ledger,
        observedSla: {
          breached: impact.breachedCount,
          nearBreach: impact.nearBreachCount,
          onTrack: impact.rows.filter((r) => r.slaLabel === 'on track').length,
          paused: impact.pausedCount,
          noSla: impact.noSlaCount,
          notVisible: impact.unavailableSlaCount,
        },
        updatedAtMs: d.clock(),
      };
      await persist();
      return { complete: true, count: 1 };
    }

    const phases: { name: LoadPhase; run: () => Promise<PhaseResult>; log: boolean }[] = [
      { name: 'organizations', run: organizations, log: true },
      { name: 'bug', run: bug, log: true },
      { name: 'requests', run: requests, log: true },
      { name: 'markers', run: markers, log: true },
      { name: 'links', run: links, log: true },
      { name: 'shaping', run: shaping, log: false },
      { name: 'observe', run: observe, log: false },
    ];
    ledger = await recoverInterrupted(ledger, 'load');
    for (const phase of phases) {
      const phaseStartMs = d.clock();
      const result = await phase.run();
      if (ledger.blocked) {
        return {
          done: true,
          phase: 'blocked',
          message: blockedText(ledger.blocked),
          outcome: 'warning',
          status: compose(lists, ledger),
        };
      }
      if (!result.complete) {
        return {
          done: false,
          phase: phase.name,
          message: SEED_PHASE_MESSAGES[phase.name],
          outcome: 'success',
          status: compose(lists, ledger),
        };
      }
      if (phase.log && result.count > 0) logEvent('seed.phase.done', { count: result.count, durationMs: d.clock() - phaseStartMs });
    }
    ledger = { ...ledger, status: 'loaded', updatedAtMs: d.clock() };
    await persist();
    const unresolved = Object.values(ledger.items).some(
      (item) => item.kind !== 'shaping' && item.state === 'unresolved',
    );
    const priorityWarning = ledger.bugPriority && !ledger.bugPriority.lowEquivalent ? seedPriorityWarning(ledger.bugPriority.name) : undefined;
    const base = unresolved ? SEED_LOADED_WITH_UNRESOLVED : SEED_LOADED;
    return {
      done: true,
      phase: 'done',
      message: priorityWarning ? (unresolved ? `${base} ${priorityWarning}` : priorityWarning) : base,
      outcome: unresolved || priorityWarning ? 'warning' : 'success',
      status: compose(lists, ledger),
    };
  }

  /** Whether the issue's reporter, creation time and project match what this ledger entry recorded at load time. */
  function sameOrigin(ledger: SeedLedger, itemId: string, item: LedgerItem, evidence: SeedEvidence): boolean {
    const projectKey = itemId === BUG_ITEM_ID ? ledger.engineeringProjectKey : ledger.serviceProjectKey;
    if (evidence.reporterAccountId === null) return false;
    if (hashAccount(ledger.seedId, evidence.reporterAccountId) !== ledger.loadedByHash) return false;
    const created = Date.parse(evidence.created);
    if (Number.isNaN(created) || created < item.startedAtMs) return false;
    return evidence.projectKey === projectKey;
  }
  const hasLedgerMarkers = (ledger: SeedLedger, itemId: string, evidence: SeedEvidence): boolean =>
    evidence.property?.seedId === ledger.seedId && evidence.property.itemId === itemId;
  async function removeStep(): Promise<SeedProgress> {
    const startMs = d.clock();
    const recorded = await loadLedger(d.store);
    const lists = await readLists({ deskId: recorded?.serviceDeskId, reuseFresh: true });
    const hidden = recorded && (await hiddenProject(recorded));
    if (hidden) {
      return {
        done: true,
        phase: 'project-not-visible',
        message: seedProjectNotVisible(hidden),
        outcome: 'refused',
        status: compose(lists, recorded),
      };
    }
    const token = d.newId();
    if (!(await acquireLock(d.store, token, d.clock()))) {
      return {
        done: true,
        phase: 'busy',
        message: SEED_BUSY,
        outcome: 'refused',
        status: compose(lists, await loadLedger(d.store)),
      };
    }
    try {
      const ledger = await loadLedger(d.store);
      if (!ledger) return await removeWithoutLedger(lists);
      return await runRemove(lists, ledger, startMs);
    } finally {
      await releaseLock(d.store, token, d.clock());
    }
  }
  /** No ledger means nothing is authorised for deletion. Labelled issues are only reported. */
  async function removeWithoutLedger(lists: Lists): Promise<SeedProgress> {
    const found = [...new Set(await d.port.findBySeedLabel())].sort();
    // Without a ledger the app created none of these, so any "[demo]" organization of the dataset is only reported (AC-81).
    // The site's organizations are listed once. A list the user cannot view is read as "none found", never as an error.
    let organizations: OrganizationRef[] = [];
    try {
      organizations = await d.port.listOrganizations();
    } catch (err) {
      if (!(err instanceof NotVisibleError)) throw err;
    }
    const present = new Set(organizations.map((o) => o.name));
    for (const name of ORGANIZATION_NAMES) {
      if (present.has(name)) found.push(name);
    }
    found.sort();
    return {
      done: true,
      phase: 'done',
      message: found.length > 0 ? SEED_NOTHING_TO_REMOVE_FOUND : SEED_NOTHING_TO_REMOVE,
      outcome: found.length > 0 ? 'warning' : 'success',
      status: { ...compose(lists, undefined), ...(found.length > 0 ? { foundNotDeleted: found } : {}) },
    };
  }
  async function runRemove(lists: Lists, existing: SeedLedger, startMs: number): Promise<SeedProgress> {
    let ledger: SeedLedger = existing;
    const persist = (): Promise<void> => saveLedger(d.store, ledger);
    const overBudget = (): boolean => d.clock() - startMs >= STEP_BUDGET_MS;
    const dropItem = (id: string): void => {
      const items = { ...ledger.items };
      delete items[id];
      ledger = { ...ledger, items, updatedAtMs: d.clock() };
    };
    /** Leaves the item in the ledger as unresolved so the final report lists it and no later step retries it. */
    const skipItem = (id: string): void => {
      ledger = transitionItem(ledger, id, 'unresolved', d.clock());
    };
    const isCandidate = (item: LedgerItem | undefined): item is LedgerItem =>
      item !== undefined && (item.state === 'created' || item.state === 'marked');
    const readEvidence = async (key: string): Promise<SeedEvidence | undefined> => {
      try {
        return await d.port.readSeedEvidence(key);
      } catch (err) {
        if (err instanceof NotVisibleError) return undefined; // already gone, or not ours to touch
        throw err;
      }
    };
    if (ledger.status !== 'removing') {
      ledger = { ...ledger, status: 'removing', updatedAtMs: d.clock() };
      await persist();
    }
    // An interrupted load may have left items in `creating` that did land. Prove and settle them before removing.
    ledger = await recoverInterrupted(ledger, 'remove');
    /** Deletes one ledger issue only when it is re-proven as the user; otherwise leaves it and reports it. */
    async function removeIssue(id: string): Promise<boolean> {
      const key = ledger.items[id]?.key;
      if (!key) return false;
      let evidence = await readEvidence(key);
      if (!evidence) {
        dropItem(id);
        await persist();
        return false;
      }
      let item = ledger.items[id];
      if (item.state === 'created') {
        if (!sameOrigin(ledger, id, item, evidence)) {
          skipItem(id);
          await persist();
          return false;
        }
        const orgItem = DATASET.find((i) => i.id === id)?.organization;
        const organizationId = orgItem ? ledger.items[orgItemId(orgItem)]?.orgId : undefined;
        try {
          await d.port.setSeedMarkers(key, { seedId: ledger.seedId, itemId: id, ...(organizationId ? { organizationId } : {}) });
        } catch (error) {
          rethrowIfNeedsAuthentication(error);
          // The property it proves against is set before anything the screens can reject, so the item counts as marked.
          if (!(error instanceof MarkersRejectedError)) throw error;
        }
        ledger = transitionItem(ledger, id, 'marked', d.clock());
        await persist();
        evidence = await readEvidence(key);
        if (!evidence) {
          dropItem(id);
          await persist();
          return false;
        }
        item = ledger.items[id];
      }
      if (!sameOrigin(ledger, id, item, evidence) || !hasLedgerMarkers(ledger, id, evidence)) {
        skipItem(id);
        await persist();
        return false;
      }
      try {
        await d.port.deleteIssue(key);
      } catch (err) {
        if (!(err instanceof NotVisibleError)) throw err;
        // The port reports 403 and 404 alike. If the issue can still be read it was not deleted (403).
        if (await readEvidence(key)) {
          skipItem(id);
          await persist();
          return false;
        }
      }
      dropItem(id);
      await persist();
      return true;
    }
    const organizationExists = async (orgId: string): Promise<boolean> => {
      try {
        await d.port.countOrganizationUsers(orgId);
        return true;
      } catch (err) {
        if (err instanceof NotVisibleError) return false;
        throw err;
      }
    };
    /** An organization goes only when the ledger says we created it and it still has no customers. */
    async function removeOrganization(id: string): Promise<boolean> {
      const item = ledger.items[id];
      if (!item.orgId || !item.createdByUs) {
        skipItem(id);
        await persist();
        return false;
      }
      try {
        if ((await d.port.countOrganizationUsers(item.orgId)) > 0) {
          skipItem(id);
          await persist();
          return false;
        }
        await d.port.deleteOrganization(item.orgId);
      } catch (err) {
        if (!(err instanceof NotVisibleError)) throw err;
        // The port reports 403 and 404 alike. If the organization can still be read it was not deleted (403).
        if (await organizationExists(item.orgId)) {
          skipItem(id);
          await persist();
          return false;
        }
      }
      dropItem(id);
      await persist();
      return true;
    }
    const phases: {
      name: keyof typeof SEED_REMOVE_PHASE_MESSAGES;
      kind: LedgerItemKind;
      run: (id: string) => Promise<boolean>;
    }[] = [
      { name: 'issues', kind: 'issue', run: removeIssue },
      { name: 'organizations', kind: 'organization', run: removeOrganization },
    ];
    for (const phase of phases) {
      const phaseStartMs = d.clock();
      let count = 0;
      for (const id of Object.keys(ledger.items)) {
        const item = ledger.items[id];
        if (item?.kind !== phase.kind || !isCandidate(item)) continue;
        if (overBudget()) {
          return {
            done: false,
            phase: phase.name,
            message: SEED_REMOVE_PHASE_MESSAGES[phase.name],
            outcome: 'success',
            status: compose(lists, ledger),
          };
        }
        if (await phase.run(id)) count++;
      }
      if (count > 0) logEvent('seed.phase.done', { count, durationMs: d.clock() - phaseStartMs });
    }
    const recorded = new Set<string>();
    const notDeleted = new Set<string>();
    for (const [id, item] of Object.entries(ledger.items)) {
      if (item.key) recorded.add(item.key);
      if (item.state !== 'unresolved') continue;
      if (item.kind === 'issue' && item.key) notDeleted.add(item.key);
      else if (item.kind === 'organization' && item.orgId) notDeleted.add(id.slice(ORG_ITEM_PREFIX.length));
    }
    for (const key of await d.port.findBySeedLabel()) {
      if (!recorded.has(key)) notDeleted.add(key);
    }
    // A load stopped by an organization the app did not create: report that organization, never delete it (AC-81).
    if (ledger.blocked?.reason === 'organization-exists') notDeleted.add(ledger.blocked.name);
    // An issue whose create could not be settled has no key. Any issue that may be it, whoever reported it, is
    // reported for any removing admin and never deleted (AC-83).
    for (const [id, item] of Object.entries(ledger.items)) {
      const spec = DATASET.find((i) => i.id === id);
      if (item.kind !== 'issue' || item.state !== 'unresolved' || item.key || !spec) continue;
      const projectKey = spec.kind === 'bug' ? ledger.engineeringProjectKey : ledger.serviceProjectKey;
      const leftovers = await d.port.findBySummary(projectKey, spec.summary, item.startedAtMs - RECOVERY_LOOKBACK_MS, 'any');
      for (const key of leftovers) {
        if (!recorded.has(key)) notDeleted.add(key);
      }
    }
    const found = [...notDeleted].sort();
    await deleteLedger(d.store);
    return {
      done: true,
      phase: 'done',
      message: found.length > 0 ? SEED_REMOVED_WITH_SKIPPED : SEED_REMOVED,
      outcome: found.length > 0 ? 'warning' : 'success',
      status: { ...compose(lists, undefined), ...(found.length > 0 ? { foundNotDeleted: found } : {}) },
    };
  }
  function newLedger(desk: ServiceDesk, engineeringProjectKey: string): SeedLedger {
    const seedId = d.newId();
    return {
      version: 1,
      seedId,
      status: 'loading',
      loadedByHash: hashAccount(seedId, d.accountId),
      serviceDeskId: desk.id,
      serviceProjectKey: desk.projectKey,
      engineeringProjectKey,
      items: {},
      updatedAtMs: d.clock(),
    };
  }

  return {
    status,
    loadStep,
    removeStep,
  };
}

import type { DemoDataPort } from '../../ports/demo-data';
import { TransientApiError, type JiraJsmPort, type ServiceDesk } from '../../ports/jira-jsm';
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
  SEED_PHASE_MESSAGES,
  SEED_REMOVING,
} from '../../shared/messages';
import { STEP_BUDGET_MS } from '../../config';
import { logEvent } from '../../shared/log';
import { createImpactService } from '../impact-service';
import type { KeyValueStore } from '../../storage/kv';
import { BUG_ITEM_ID, DATASET, ORGANIZATION_NAMES } from './dataset';
import {
  acquireLock,
  hashAccount,
  loadLedger,
  releaseLock,
  saveLedger,
  transitionItem,
  type LedgerItem,
  type LedgerItemKind,
  type LedgerItemState,
  type ObservedSla,
  type SeedLedger,
} from './ledger';

export interface SeedTarget {
  serviceDeskId: string;
  engineeringProjectKey: string;
}

export interface SeedStatusView {
  jsm: 'available' | 'missing';
  serviceDesks: ServiceDesk[];
  engineeringProjects: { key: string; name: string }[];
  state: 'none' | 'partial' | 'loaded' | 'removing';
  created: { bug?: string; linked: string[]; unlinked: string[]; organizations: string[] };
  observedSla?: ObservedSla;
  blockedReason?: string; // AC-39, AC-41
}

export interface SeedProgress {
  done: boolean;
  phase: string;
  message: string;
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
  loadStep(target: SeedTarget): Promise<SeedProgress>;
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
}

type LoadPhase = keyof typeof SEED_PHASE_MESSAGES;

/** Thrown inside a step when the site cannot supply what the dataset needs. */
class BlockedError extends Error {}

const BUG_PRIORITY_NAMES = ['Low', 'Lowest', 'Minor', 'Trivial'] as const;
const linkItemId = (datasetId: string): string => `link:${datasetId}`;
const SHAPING_COMMENT = 'Thanks, we are investigating.';
/** How far before an item's recorded start a recovered issue may have been created (clock and index slack). */
const RECOVERY_LOOKBACK_MS = 60_000;

export function createSeeder(d: SeederDeps): Seeder {
  async function readLists(): Promise<Lists> {
    if ((await d.port.getJsmStatus()) === 'missing') {
      return { jsm: 'missing', serviceDesks: [], engineeringProjects: [], blockedReason: REQUIRES_JSM };
    }
    const desks = await d.port.listServiceDesks();
    const eligible: ServiceDesk[] = [];
    for (const desk of desks) {
      if ((await d.port.findRequestType(desk.id)) !== null) eligible.push(desk);
    }
    const engineeringProjects = (await d.port.listCreatableProjects()).map((p) => ({ key: p.key, name: p.name }));
    let blockedReason: string | undefined;
    if (desks.length === 0) blockedReason = NO_SERVICE_PROJECT;
    else if (eligible.length === 0) blockedReason = NO_REQUEST_TYPE;
    else if (engineeringProjects.length === 0) blockedReason = NO_ENGINEERING_PROJECT;
    return {
      jsm: 'available',
      serviceDesks: eligible,
      engineeringProjects,
      ...(blockedReason ? { blockedReason } : {}),
    };
  }

  function compose(lists: Lists, ledger: SeedLedger | undefined): SeedStatusView {
    return {
      ...lists,
      state: ledger ? STATE_OF[ledger.status] : 'none',
      created: createdFrom(ledger),
      ...(ledger?.observedSla ? { observedSla: ledger.observedSla } : {}),
    };
  }

  async function status(): Promise<SeedStatusView> {
    const ledger = await loadLedger(d.store);
    return compose(await readLists(), ledger);
  }

  async function loadStep(target: SeedTarget): Promise<SeedProgress> {
    const startMs = d.clock();
    const lists = await readLists();
    const stop = async (phase: string, message: string): Promise<SeedProgress> => ({
      done: true,
      phase,
      message,
      status: compose(lists, await loadLedger(d.store)),
    });
    if (lists.blockedReason) return stop('blocked', lists.blockedReason);
    const desk = lists.serviceDesks.find((s) => s.id === target.serviceDeskId);
    const projectKnown = lists.engineeringProjects.some((p) => p.key === target.engineeringProjectKey);
    if (!desk || !projectKnown) return stop('invalid', MESSAGES['invalid-input']);

    const token = d.newId();
    if (!(await acquireLock(d.store, token, d.clock()))) return stop('busy', SEED_BUSY);
    try {
      const existing = await loadLedger(d.store);
      if (existing?.status === 'loaded') return await stop('done', SEED_ALREADY_PRESENT);
      if (existing?.status === 'removing') return await stop('removing', SEED_REMOVING);
      return await runLoad(lists, desk, target.engineeringProjectKey, existing, startMs);
    } catch (err) {
      if (err instanceof BlockedError) return await stop('blocked', MESSAGES.blocked);
      throw err;
    } finally {
      await releaseLock(d.store, token);
    }
  }

  async function runLoad(
    lists: Lists,
    desk: ServiceDesk,
    engineeringProjectKey: string,
    existing: SeedLedger | undefined,
    startMs: number,
  ): Promise<SeedProgress> {
    let ledger: SeedLedger = existing ?? newLedger(desk, engineeringProjectKey);
    if (!existing) await saveLedger(d.store, ledger);
    const persist = (): Promise<void> => saveLedger(d.store, ledger);
    const overBudget = (): boolean => d.clock() - startMs >= STEP_BUDGET_MS;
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

    /** An organization found by exact name is ours only when it has no customers; none found means the create never landed. */
    async function recoverOrganization(id: string): Promise<void> {
      const name = id.slice(ORG_ITEM_PREFIX.length);
      const found = await d.port.findOrganizationByName(name);
      if (!found) {
        const org = await d.port.createOrganization(name, desk.id);
        move(id, 'created', { orgId: org.id, createdByUs: true });
        return;
      }
      const customers = await d.port.countOrganizationUsers(found.id);
      move(id, 'created', { orgId: found.id, createdByUs: customers === 0 });
    }

    /** An issue is adopted only when it is provably ours: the loading admin, one exact match. Anything else is left alone. */
    async function recoverIssue(id: string, item: LedgerItem): Promise<void> {
      const spec = DATASET.find((i) => i.id === id);
      const loadedByCurrentAdmin = hashAccount(ledger.seedId, d.accountId) === ledger.loadedByHash;
      if (!spec || !loadedByCurrentAdmin) {
        move(id, 'unresolved');
        return;
      }
      const projectKey = spec.kind === 'bug' ? ledger.engineeringProjectKey : ledger.serviceProjectKey;
      const matches = await d.port.findBySummary(projectKey, spec.summary, item.startedAtMs - RECOVERY_LOOKBACK_MS);
      if (matches.length === 1) move(id, 'created', { key: matches[0] });
      else move(id, 'unresolved');
    }

    /** Settles every item an interrupted run left in creating, saving after each. */
    async function recover(): Promise<void> {
      for (const [id, item] of Object.entries(ledger.items)) {
        if (item.state !== 'creating') continue;
        if (item.kind === 'organization') await recoverOrganization(id);
        else if (item.kind === 'issue') await recoverIssue(id, item);
        else continue;
        await persist();
      }
    }

    async function organizations(): Promise<PhaseResult> {
      let count = 0;
      for (const name of ORGANIZATION_NAMES) {
        const id = orgItemId(name);
        if (ledger.items[id]) {
          assertSettled(id);
          continue;
        }
        if (overBudget()) return { complete: false, count };
        add(id, 'organization');
        await persist();
        const org = await d.port.createOrganization(name, desk.id);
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
        return { complete: true, count: 0 };
      }
      if (overBudget()) return { complete: false, count: 0 };
      const issueType = await d.port.findBugIssueType(engineeringProjectKey);
      if (!issueType) throw new BlockedError();
      const priorityName = await d.port.findPriority(BUG_PRIORITY_NAMES);
      add(spec.id, 'issue');
      await persist();
      const key = await d.port.createBug({
        projectKey: engineeringProjectKey,
        issueTypeId: issueType.id,
        summary: spec.summary,
        description: spec.description,
        priorityName,
      });
      move(spec.id, 'created', { key });
      await persist();
      return { complete: true, count: 1 };
    }

    async function requests(): Promise<PhaseResult> {
      let count = 0;
      let requestTypeId: string | null | undefined;
      for (const spec of DATASET) {
        if (spec.kind !== 'request') continue;
        if (ledger.items[spec.id]) {
          assertSettled(spec.id);
          continue;
        }
        if (overBudget()) return { complete: false, count };
        requestTypeId ??= await d.port.findRequestType(desk.id);
        if (!requestTypeId) throw new BlockedError();
        add(spec.id, 'issue');
        await persist();
        const key = await d.port.createRequest({
          serviceDeskId: desk.id,
          requestTypeId,
          summary: spec.summary,
          description: spec.description,
        });
        move(spec.id, 'created', { key });
        await persist();
        count++;
      }
      return { complete: true, count };
    }

    async function markers(): Promise<PhaseResult> {
      let count = 0;
      for (const spec of DATASET) {
        if (ledger.items[spec.id]?.state !== 'created') continue;
        if (overBudget()) return { complete: false, count };
        const organizationId = spec.organization ? ledger.items[orgItemId(spec.organization)]?.orgId : undefined;
        if (spec.organization && !organizationId) throw new Error('Ledger organization has no id');
        await d.port.setSeedMarkers(keyOf(spec.id), {
          seedId: ledger.seedId,
          itemId: spec.id,
          ...(organizationId ? { organizationId } : {}),
        });
        move(spec.id, 'marked');
        await persist();
        count++;
      }
      return { complete: true, count };
    }

    async function links(): Promise<PhaseResult> {
      let count = 0;
      let bugLinks: Set<string> | undefined;
      if (isUnresolved(BUG_ITEM_ID)) return { complete: true, count: 0 };
      const bugKey = keyOf(BUG_ITEM_ID);
      for (const spec of DATASET) {
        const id = linkItemId(spec.id);
        if (!spec.linked || ledger.items[id]?.state === 'done' || isUnresolved(spec.id)) continue;
        if (overBudget()) return { complete: false, count };
        const requestKey = keyOf(spec.id);
        bugLinks ??= new Set((await d.port.getBug(bugKey)).linkedIssueKeys);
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
        count++;
      }
      return { complete: true, count };
    }

    /** Best effort: nudges two SLA clocks. A failure is recorded as unresolved and never fails the load. */
    async function shaping(): Promise<PhaseResult> {
      const steps: { id: string; targetId: string; run: (key: string) => Promise<unknown> }[] = [
        { id: 'shape:comment:L6', targetId: 'L6', run: (key) => d.port.addPublicComment(key, SHAPING_COMMENT) },
        { id: 'shape:waiting:L4', targetId: 'L4', run: (key) => d.port.moveToWaitingForCustomer(key) },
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
        } catch {
          move(step.id, 'unresolved');
        }
        await persist();
      }
      return { complete: true, count };
    }

    /** Reads the seeded bug's impact as the user and stores the SLA states it shows. */
    async function observe(): Promise<PhaseResult> {
      if (ledger.observedSla || isUnresolved(BUG_ITEM_ID)) return { complete: true, count: 0 };
      const panel = await createImpactService({ port: d.port, clock: d.clock }).getPanel(keyOf(BUG_ITEM_ID));
      if (panel.state === 'error') throw new TransientApiError();
      if (panel.state !== 'ok') return { complete: true, count: 0 };
      const { impact } = panel;
      ledger = {
        ...ledger,
        observedSla: {
          breached: impact.breachedCount,
          nearBreach: impact.nearBreachCount,
          onTrack: impact.rows.filter((r) => r.slaLabel === 'on track').length,
          paused: impact.pausedCount,
          noSla: impact.noSlaCount,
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
    await recover();
    for (const phase of phases) {
      const phaseStartMs = d.clock();
      const result = await phase.run();
      if (!result.complete) {
        return { done: false, phase: phase.name, message: SEED_PHASE_MESSAGES[phase.name], status: compose(lists, ledger) };
      }
      if (phase.log && result.count > 0) logEvent('seed.phase.done', { count: result.count, durationMs: d.clock() - phaseStartMs });
    }
    ledger = { ...ledger, status: 'loaded', updatedAtMs: d.clock() };
    await persist();
    const unresolved = Object.values(ledger.items).some(
      (item) => item.kind !== 'shaping' && item.state === 'unresolved',
    );
    return {
      done: true,
      phase: 'done',
      message: unresolved ? SEED_LOADED_WITH_UNRESOLVED : SEED_LOADED,
      status: compose(lists, ledger),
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
    removeStep: () => Promise.reject(new Error('not implemented')),
  };
}

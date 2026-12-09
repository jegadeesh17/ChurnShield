import type { DemoDataPort } from '../../ports/demo-data';
import type { JiraJsmPort, ServiceDesk } from '../../ports/jira-jsm';
import {
  NO_ENGINEERING_PROJECT,
  NO_REQUEST_TYPE,
  NO_SERVICE_PROJECT,
  REQUIRES_JSM,
} from '../../shared/messages';
import type { KeyValueStore } from '../../storage/kv';
import { DATASET, BUG_ITEM_ID } from './dataset';
import { loadLedger, type ObservedSla, type SeedLedger } from './ledger';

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

export function createSeeder(d: SeederDeps): Seeder {
  async function status(): Promise<SeedStatusView> {
    const ledger = await loadLedger(d.store);
    const base = {
      state: ledger ? STATE_OF[ledger.status] : ('none' as const),
      created: createdFrom(ledger),
      ...(ledger?.observedSla ? { observedSla: ledger.observedSla } : {}),
    };
    if ((await d.port.getJsmStatus()) === 'missing') {
      return { jsm: 'missing', serviceDesks: [], engineeringProjects: [], ...base, blockedReason: REQUIRES_JSM };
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
      ...base,
      ...(blockedReason ? { blockedReason } : {}),
    };
  }

  return {
    status,
    loadStep: () => Promise.reject(new Error('not implemented')),
    removeStep: () => Promise.reject(new Error('not implemented')),
  };
}

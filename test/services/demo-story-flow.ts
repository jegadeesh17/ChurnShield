import { NEEDS_AUTHENTICATION_ERR } from '@forge/api/out/api/errors';
import { InMemoryJiraJsm, type FakeData } from '../../src/adapters/fake/jira-jsm-fake';
import { toPanelViewModel, type PanelViewModel } from '../../src/frontend/view-model';
import { runFindCandidates, type FindCandidatesDeps } from '../../src/actions/find-candidates';
import { runLinkRequests, type LinkRequestsDeps } from '../../src/actions/link-requests';
import type { DemoDataPort } from '../../src/ports/demo-data';
import type { JiraJsmPort } from '../../src/ports/jira-jsm';
import { getImpact, type PanelDeps } from '../../src/resolvers/panel';
import { getSeedStatus, removeStep, seedStep, type AdminDeps } from '../../src/resolvers/admin';
import type { PanelResult } from '../../src/services/impact-service';
import { DATASET } from '../../src/services/seeder/dataset';
import type { SeedProgress, SeedStatusView } from '../../src/services/seeder/seeder';
import { MemoryStore } from '../../src/storage/kv';

/** Shared fixture for the evaluator story: a fake site with one pre-existing request and bug that the seeder must not touch. */

export const NOW = Date.parse('2026-12-15T10:00:00Z');
export const TARGET = { serviceDeskId: '1', engineeringProjectKey: 'PLAT' };
export const ADMIN_CONTEXT = { accountId: 'acct-1' };
/** Terms an agent would plausibly send for this bug. */
export const AGENT_TERMS = 'login, sign in, sso, redirect, locked out, session, idle';
export const PRE_EXISTING_REQUEST = 'ITS-50';
export const PRE_EXISTING_BUG = 'PLAT-7';
/** A key the user could have pasted from before a request moved; the fake reads it as the planted match U5. */
export const MOVED_OLD_KEY = 'ITS-40';
export const BUG_SUMMARY = DATASET.find((d) => d.id === 'bug')?.summary ?? '';

/** Planted ids as the dataset names them; U5 is the one that moves. */
export const PLANTED_IDS = ['U1', 'U2', 'U3', 'U4', 'U5'] as const;

export type SiteOptions = Pick<FakeData, 'jsmAvailable'>;

export function makeSite(options: SiteOptions = {}): InMemoryJiraJsm {
  const fake = new InMemoryJiraJsm({
    ...options,
    projects: [
      { key: 'ITS', name: 'IT Support', type: 'service_desk', serviceDeskId: '1' },
      { key: 'PLAT', name: 'Platform', type: 'software' },
    ],
    issues: [
      { key: PRE_EXISTING_REQUEST, projectKey: 'ITS', summary: 'Printer on floor two is offline' },
      { key: PRE_EXISTING_BUG, projectKey: 'PLAT', summary: 'Dashboard export times out', priorityName: 'High' },
    ],
    links: [{ from: PRE_EXISTING_BUG, to: PRE_EXISTING_REQUEST, type: 'Relates' }],
  });
  fake.now = () => NOW;
  fake.accountId = 'acct-1';
  return fake;
}

/** The key of the one issue with this summary. Used after a load to find what the seeder created. */
export function keyOfSummary(fake: InMemoryJiraJsm, summary: string): string {
  const found = [...fake.issues.values()].find((i) => i.summary === summary);
  if (!found) throw new Error(`no issue with the expected summary`);
  return found.key;
}

/** Keys of the seeded bug and requests by dataset id, read from the site after a load. */
export function seededKeys(fake: InMemoryJiraJsm): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of DATASET) out[item.id] = keyOfSummary(fake, item.summary);
  return out;
}

export function adminDepsFor(port: DemoDataPort & JiraJsmPort, store: MemoryStore = new MemoryStore()): AdminDeps {
  let n = 0;
  return { createPort: () => port, store, clock: () => NOW, newId: () => `id-${++n}` };
}

export function panelDepsFor(port: JiraJsmPort): PanelDeps {
  return { createPort: () => port, clock: () => NOW };
}

export function findDepsFor(port: JiraJsmPort): FindCandidatesDeps {
  return { createPort: () => port };
}

export function linkDepsFor(port: JiraJsmPort): LinkRequestsDeps {
  return { createPort: () => port };
}

export async function loadDemo(deps: AdminDeps, maxSteps = 100): Promise<SeedProgress> {
  for (let i = 0; i < maxSteps; i++) {
    const result = await seedStep({ context: ADMIN_CONTEXT, payload: TARGET }, deps);
    if (!result.ok) throw new Error(`load refused with ${result.code}`);
    if (result.data.done) return result.data;
  }
  throw new Error('load did not finish');
}

export async function removeDemo(deps: AdminDeps, maxSteps = 100): Promise<SeedProgress> {
  for (let i = 0; i < maxSteps; i++) {
    const result = await removeStep({ context: ADMIN_CONTEXT }, deps);
    if (!result.ok) throw new Error(`remove refused with ${result.code}`);
    if (result.data.done) return result.data;
  }
  throw new Error('removal did not finish');
}

export async function statusOf(deps: AdminDeps): Promise<SeedStatusView> {
  const result = await getSeedStatus({ context: ADMIN_CONTEXT }, deps);
  if (!result.ok) throw new Error(`status refused with ${result.code}`);
  return result.data;
}

/** The panel as the resolver returns it, and as the view model turns it into text. */
export async function panelOf(bugKey: string, deps: PanelDeps): Promise<{ result: PanelResult; view: PanelViewModel }> {
  const result = await getImpact({ context: { extension: { issue: { key: bugKey } } } }, deps);
  return { result, view: toPanelViewModel(result) };
}

export type OkPanel = Extract<PanelViewModel, { kind: 'ok' }>;

export function okPanel(view: PanelViewModel): OkPanel {
  if (view.kind !== 'ok') throw new Error(`expected an ok panel, got ${view.kind}`);
  return view;
}

export function linkRequests(bugKey: string, keys: readonly string[], deps: LinkRequestsDeps) {
  return runLinkRequests({ bugKey, requestKeys: keys.join(', ') }, deps);
}

export function findHiddenMatches(bugKey: string, deps: FindCandidatesDeps) {
  return runFindCandidates({ bugKey, searchTerms: AGENT_TERMS }, deps);
}

export function consentError(): Error {
  const err = new Error('needs authentication');
  err.name = NEEDS_AUTHENTICATION_ERR;
  return err;
}

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InMemoryJiraJsm } from '../../src/adapters/fake/jira-jsm-fake';
import type { DemoDataPort } from '../../src/ports/demo-data';
import type { JiraJsmPort } from '../../src/ports/jira-jsm';
import { runFindCandidates } from '../../src/actions/find-candidates';
import { runLinkRequests } from '../../src/actions/link-requests';
import { getImpact } from '../../src/resolvers/panel';
import {
  AGENT_TERMS,
  MOVED_OLD_KEY,
  adminDepsFor,
  consentError,
  findDepsFor,
  linkDepsFor,
  loadDemo,
  makeSite,
  panelDepsFor,
  panelOf,
  removeDemo,
  seededKeys,
} from './demo-story-flow';

/** Every method of the two port interfaces the app calls. Each call through the wrapper counts once. */
const PORT_METHODS: readonly (keyof JiraJsmPort | keyof DemoDataPort)[] = [
  'getJsmStatus',
  'getBug',
  'getRequests',
  'getSla',
  'listServiceDesks',
  'searchRequests',
  'getDraftFields',
  'createRelatesLink',
  'isSiteAdmin',
  'canBrowseProject',
  'listCreatableProjects',
  'findRequestType',
  'findBugIssueType',
  'findPriority',
  'createBug',
  'setPriority',
  'createRequest',
  'setSeedMarkers',
  'readSeedEvidence',
  'findBySeedLabel',
  'findBySummary',
  'findOrganizationByName',
  'listOrganizations',
  'createOrganization',
  'countOrganizationUsers',
  'deleteOrganization',
  'addPublicComment',
  'moveToWaitingForCustomer',
  'deleteIssue',
];

interface Counter {
  calls: number;
  /** The method name of each call, in order. */
  names: string[];
}

/**
 * Wraps the fake so that the call numbered `failAt` (1-based, counted over all port calls) rejects with `error`
 * and never reaches the fake. Every other call behaves exactly as before.
 */
function instrumented(fake: InMemoryJiraJsm, failAt: number | undefined, error: Error): { port: InMemoryJiraJsm; counter: Counter } {
  const counter: Counter = { calls: 0, names: [] };
  const port = new Proxy(fake, {
    get(target, prop) {
      const value: unknown = Reflect.get(target, prop, target);
      if (typeof prop !== 'string' || typeof value !== 'function') return value;
      if (!(PORT_METHODS as readonly string[]).includes(prop)) return value;
      return (...args: unknown[]) => {
        counter.calls += 1;
        counter.names.push(prop);
        if (counter.calls === failAt) return Promise.reject(error);
        return Reflect.apply(value, target, args) as Promise<unknown>;
      };
    },
  });
  return { port, counter };
}

interface StoryRun {
  /** True only when every step finished without an error. */
  reachedEnd: boolean;
  /** The first error a step raised, if any. */
  thrown?: unknown;
}

/**
 * The evaluator story in the order a judge follows it: load, panel, find, link (one key moved), panel, remove.
 * Stops at the first error, which is what a resolver or action hands back to the platform.
 */
async function runStory(port: InMemoryJiraJsm): Promise<StoryRun> {
  try {
    const deps = adminDepsFor(port);
    await loadDemo(deps);
    const keys = seededKeys(port);
    await panelOf(keys.bug, panelDepsFor(port));
    await runFindCandidates({ bugKey: keys.bug, searchTerms: AGENT_TERMS }, findDepsFor(port));
    port.movedKeys.set(MOVED_OLD_KEY, keys.U5);
    await runLinkRequests(
      { bugKey: keys.bug, requestKeys: [keys.U1, keys.U2, keys.U3, keys.U4, MOVED_OLD_KEY].join(', ') },
      linkDepsFor(port),
    );
    await panelOf(keys.bug, panelDepsFor(port));
    await removeDemo(deps);
    return { reachedEnd: true };
  } catch (thrown) {
    return { reachedEnd: false, thrown };
  }
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('a consent error at any port call in the evaluator story reaches the caller unchanged (AC-66)', () => {
  it('the story finishes when nothing is injected, and makes more than one call per step', async () => {
    const { port, counter } = instrumented(makeSite(), undefined, consentError());
    const run = await runStory(port);
    expect(run).toEqual({ reachedEnd: true });
    expect(counter.calls).toBeGreaterThan(100);
  });

  it('for every call number, the story stops and the step rejects with the same error object', async () => {
    const baseline = instrumented(makeSite(), undefined, consentError());
    expect((await runStory(baseline.port)).reachedEnd).toBe(true);
    const total = baseline.counter.calls;

    const failures: string[] = [];
    for (let k = 1; k <= total; k++) {
      const error = consentError();
      const { port, counter } = instrumented(makeSite(), k, error);
      const run = await runStory(port);
      if (run.reachedEnd || run.thrown !== error) {
        failures.push(`call ${k} (${counter.names[k - 1] ?? 'unknown'}) did not surface unchanged`);
      }
    }
    expect(failures).toEqual([]);
  });

  it('the consent error is not recast as a fixed panel or action message at the boundary', async () => {
    const error = consentError();
    const { port } = instrumented(makeSite(), 1, error);
    await expect(getImpact({ context: { extension: { issue: { key: 'PLAT-7' } } } }, panelDepsFor(port))).rejects.toBe(
      error,
    );
    const { port: findPort } = instrumented(makeSite(), 1, error);
    await expect(runFindCandidates({ bugKey: 'PLAT-7' }, findDepsFor(findPort))).rejects.toBe(error);
    const { port: linkPort } = instrumented(makeSite(), 1, error);
    await expect(runLinkRequests({ bugKey: 'PLAT-7', requestKeys: 'ITS-50' }, linkDepsFor(linkPort))).rejects.toBe(error);
  });
});

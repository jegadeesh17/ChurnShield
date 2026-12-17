import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminResult } from '../../../src/resolvers/admin';
import type { SeedProgress, SeedStatusView } from '../../../src/services/seeder/seeder';
import {
  NO_REQUEST_TYPE,
  REQUIRES_JSM,
  seedOrganizationExists,
  seedProjectNotVisible,
  SEED_BUSY,
  SEED_MARKERS_REJECTED,
  SEED_OTHER_ADMIN,
  SEED_REMOVING,
} from '../../../src/shared/messages';
import { buttonLabelled, byTag, mount, press, renderedPage, textOf, textsOf } from './forge-ui-stub';

const bridge = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock('@forge/react', async () => (await import('./forge-ui-stub')).forgeReactStub);
vi.mock('@forge/bridge', () => ({ invoke: bridge.invoke }));

const TARGET = {
  serviceProjectKey: 'ITS',
  serviceProjectName: 'IT Support',
  engineeringProjectKey: 'PLAT',
  engineeringProjectName: 'Platform',
};

const status = (extra: Partial<SeedStatusView> = {}): SeedStatusView => ({
  jsm: 'available',
  serviceDesks: [{ id: '10', projectKey: 'ITS', projectName: 'IT Support' }],
  engineeringProjects: [{ key: 'PLAT', name: 'Platform' }],
  state: 'none',
  created: { linked: [], unlinked: [], organizations: [] },
  ...extra,
});

const progress = (outcome: SeedProgress['outcome'], message: string, phase = 'done'): AdminResult<SeedProgress> => ({
  ok: true,
  data: { done: true, phase, message, outcome, status: status() },
});

interface Handlers {
  getSeedStatus: () => Promise<AdminResult<SeedStatusView>>;
  seedStep: (payload: unknown) => Promise<AdminResult<SeedProgress>>;
  removeStep: (payload: unknown) => Promise<AdminResult<SeedProgress>>;
}
let handlers: Handlers;
const calls = (fn: string) => bridge.invoke.mock.calls.filter((c) => c[0] === fn);

beforeAll(async () => {
  await import('../../../src/frontend/admin');
});

beforeEach(() => {
  handlers = {
    getSeedStatus: async () => ({ ok: true, data: status() }),
    seedStep: async () => progress('success', 'Demo data loaded.'),
    removeStep: async () => progress('success', 'Demo data removed.'),
  };
  bridge.invoke.mockReset().mockImplementation(async (fn: keyof Handlers, payload: unknown) => handlers[fn](payload));
});

const noticeOf = (r: Awaited<ReturnType<typeof mount>>) => {
  const n = byTag(r, 'notice')[0];
  if (!n) return null;
  const message = n.findAll((c) => c.type === 'text')[0];
  return { appearance: n.props.appearance, title: n.props.title, text: message ? textOf(message) : '' };
};

describe('demo data page: step notice', () => {
  it.each([
    ['success', 'success', 'Completed', 'Demo data loaded.'],
    ['warning', 'warning', 'Completed with items to review', 'Demo data loaded, but some items could not be verified.'],
    ['refused', 'warning', 'Not completed', 'Another demo data operation is running. Try again in a minute.'],
  ] as const)('outcome %s gives a %s notice titled "%s"', async (outcome, appearance, title, message) => {
    handlers.seedStep = async () => progress(outcome, message);
    const r = await mount(renderedPage());
    await press(buttonLabelled(r, 'Load demo data'));
    expect(noticeOf(r)).toEqual({ appearance, title, text: message });
  });

  it('a refused invalid project choice asks for both projects and never mentions issue keys', async () => {
    handlers.seedStep = async () =>
      progress('refused', 'The request was not valid. Check the issue keys and try again.', 'invalid');
    const r = await mount(renderedPage());
    await press(buttonLabelled(r, 'Load demo data'));
    const notice = noticeOf(r);
    expect(notice?.appearance).toBe('warning');
    expect(notice?.text).toBe('Choose a service project and an engineering project, then load again.');
  });

  it('the resolver error envelope is an error notice, and the status is read again afterwards', async () => {
    handlers.seedStep = async () => ({
      ok: false,
      code: 'transient',
      message: 'Loading demo data failed. Could not load customer requests. Try again.',
    });
    const r = await mount(renderedPage());
    const before = calls('getSeedStatus').length;
    await press(buttonLabelled(r, 'Load demo data'));
    expect(noticeOf(r)).toEqual({
      appearance: 'error',
      title: 'Something went wrong',
      text: 'Loading demo data failed. Could not load customer requests. Try again.',
    });
    expect(calls('getSeedStatus').length).toBeGreaterThan(before);
  });

  it('a step that throws shows an error notice and reads the status again', async () => {
    handlers.removeStep = async () => {
      throw new Error('bridge down');
    };
    handlers.getSeedStatus = async () => ({ ok: true, data: status({ state: 'loaded', target: TARGET, startedByYou: true }) });
    const r = await mount(renderedPage());
    const before = calls('getSeedStatus').length;
    await press(buttonLabelled(r, 'Remove demo data'));
    expect(noticeOf(r)).toEqual({
      appearance: 'error',
      title: 'Something went wrong',
      text: 'Removing demo data failed. Something went wrong. Try again.',
    });
    expect(calls('getSeedStatus').length).toBeGreaterThan(before);
  });
});

describe('demo data page: status read', () => {
  it('shows an error with a Try again control when the status read fails, and recovers on retry', async () => {
    let fail = true;
    handlers.getSeedStatus = async () =>
      fail
        ? { ok: false, code: 'transient', message: 'Reading demo data status failed. Could not load customer requests. Try again.' }
        : { ok: true, data: status() };
    const r = await mount(renderedPage());
    expect(noticeOf(r)).toMatchObject({
      appearance: 'error',
      text: 'Reading demo data status failed. Could not load customer requests. Try again.',
    });
    expect(buttonLabelled(r, 'Load demo data')).toBeUndefined();

    fail = false;
    await press(buttonLabelled(r, 'Try again'));
    expect(byTag(r, 'notice')).toHaveLength(0);
    expect(buttonLabelled(r, 'Load demo data')?.props.isDisabled).toBe(false);
  });

  it('does not repeat the Jira page title as a heading', async () => {
    const r = await mount(renderedPage());
    expect(byTag(r, 'heading')).toHaveLength(0);
  });
});

/** Jira shows the module title "ChurnShield demo data" as the one page heading; the page body adds none (AC-84). */
describe('demo data page: one page heading in every state (AC-84)', () => {
  const NOT_ADMIN = 'Only Jira administrators can manage demo data.';
  const cases: [string, () => Promise<AdminResult<SeedStatusView>>][] = [
    ['none', async () => ({ ok: true, data: status() })],
    ['partial', async () => ({ ok: true, data: status({ state: 'partial', target: TARGET, startedByYou: true }) })],
    ['loaded', async () => ({ ok: true, data: status({ state: 'loaded', target: TARGET, startedByYou: true }) })],
    ['removing', async () => ({ ok: true, data: status({ state: 'removing', target: TARGET, startedByYou: true }) })],
    ['blocked', async () => ({ ok: true, data: status({ state: 'partial', target: TARGET, startedByYou: true, blockedReason: SEED_MARKERS_REJECTED }) })],
    ['JSM missing', async () => ({ ok: true, data: status({ jsm: 'missing', serviceDesks: [], engineeringProjects: [], blockedReason: REQUIRES_JSM }) })],
    ['not admin', async () => ({ ok: false, code: 'not-admin', message: NOT_ADMIN })],
    ['error', async () => ({ ok: false, code: 'transient', message: 'Reading demo data status failed. Try again.' })],
  ];

  it.each(cases)('%s: the page body renders no heading of its own', async (_name, read) => {
    handlers.getSeedStatus = read;
    const r = await mount(renderedPage());
    expect(byTag(r, 'heading')).toHaveLength(0);
  });

  it('loading: no heading while the first status read is pending', async () => {
    handlers.getSeedStatus = () => new Promise(() => undefined);
    const r = await mount(renderedPage());
    expect(byTag(r, 'spinner').length).toBeGreaterThan(0);
    expect(byTag(r, 'heading')).toHaveLength(0);
  });

  it('the subtitle describes requests about the same problem, not linked and unlinked ones (AC-53)', async () => {
    handlers.getSeedStatus = async () => ({ ok: true, data: status() });
    const r = await mount(renderedPage());
    expect(textsOf(r)).toContain(
      'Load a sample bug and customer requests that describe the same problem, then remove them when you are done.',
    );
    expect(textsOf(r).some((t) => /unlinked/i.test(t))).toBe(false);
  });

  it('a not-admin refusal shows its message once and no controls', async () => {
    handlers.getSeedStatus = async () => ({ ok: false, code: 'not-admin', message: NOT_ADMIN });
    const r = await mount(renderedPage());
    expect(textsOf(r).filter((t) => t === NOT_ADMIN)).toHaveLength(1);
    expect(buttonLabelled(r, 'Load demo data')).toBeUndefined();
  });

  it('a failed step leaves no heading either', async () => {
    handlers.seedStep = async () => ({ ok: false, code: 'transient', message: 'Loading demo data failed. Try again.' });
    const r = await mount(renderedPage());
    await press(buttonLabelled(r, 'Load demo data'));
    expect(byTag(r, 'heading')).toHaveLength(0);
  });
});

describe('demo data page: at most one error notice (AC-85)', () => {
  const STEP_FAILED = 'Removing demo data failed. Could not load customer requests. Try again.';
  const READ_FAILED = 'Reading demo data status failed. Could not load customer requests. Try again.';
  const REMOVE_AND_READ_FAILED =
    'Removing demo data failed and the page could not read its status. Select Try again, then run the step again.';
  const LOAD_AND_READ_FAILED =
    'Loading demo data failed and the page could not read its status. Select Try again, then run the step again.';

  it('a failed step followed by a failed status re-read shows one error notice, with Try again', async () => {
    let reads = 0;
    handlers.getSeedStatus = async () => {
      reads += 1;
      return reads === 1
        ? { ok: true, data: status({ state: 'loaded', target: TARGET, startedByYou: true }) }
        : { ok: false, code: 'transient', message: READ_FAILED };
    };
    handlers.removeStep = async () => ({ ok: false, code: 'transient', message: STEP_FAILED });
    const r = await mount(renderedPage());
    await press(buttonLabelled(r, 'Remove demo data'));

    expect(byTag(r, 'notice')).toHaveLength(1);
    expect(noticeOf(r)).toMatchObject({ appearance: 'error', text: REMOVE_AND_READ_FAILED });
    expect(textsOf(r)).not.toContain(STEP_FAILED);
    expect(textsOf(r)).not.toContain(READ_FAILED);
    expect(buttonLabelled(r, 'Try again')).toBeDefined();
  });

  it('a failed load followed by a failed status re-read names the load in the one notice', async () => {
    let reads = 0;
    handlers.getSeedStatus = async () => {
      reads += 1;
      return reads === 1 ? { ok: true, data: status() } : { ok: false, code: 'transient', message: READ_FAILED };
    };
    handlers.seedStep = async () => ({ ok: false, code: 'transient', message: 'Loading demo data failed. Try again.' });
    const r = await mount(renderedPage());
    await press(buttonLabelled(r, 'Load demo data'));
    expect(byTag(r, 'notice')).toHaveLength(1);
    expect(noticeOf(r)).toMatchObject({ appearance: 'error', text: LOAD_AND_READ_FAILED });
  });

  it('a step that throws, then a status read that throws, shows one error notice', async () => {
    let reads = 0;
    handlers.getSeedStatus = async () => {
      reads += 1;
      if (reads > 1) throw new Error('bridge down');
      return { ok: true, data: status({ state: 'loaded', target: TARGET, startedByYou: true }) };
    };
    handlers.removeStep = async () => {
      throw new Error('bridge down');
    };
    const r = await mount(renderedPage());
    await press(buttonLabelled(r, 'Remove demo data'));
    expect(byTag(r, 'notice')).toHaveLength(1);
    expect(noticeOf(r)).toMatchObject({ appearance: 'error', text: REMOVE_AND_READ_FAILED });
  });

  it('a status read that fails on its own keeps its own text', async () => {
    handlers.getSeedStatus = async () => ({ ok: false, code: 'transient', message: READ_FAILED });
    const r = await mount(renderedPage());
    expect(noticeOf(r)).toMatchObject({ appearance: 'error', text: READ_FAILED });
  });

  it('a failed step with a working status re-read keeps the step notice as the only notice', async () => {
    handlers.seedStep = async () => ({ ok: false, code: 'transient', message: STEP_FAILED });
    const r = await mount(renderedPage());
    await press(buttonLabelled(r, 'Load demo data'));
    expect(byTag(r, 'notice')).toHaveLength(1);
    expect(noticeOf(r)).toMatchObject({ appearance: 'error', text: STEP_FAILED });
  });

  it('Try again after both failed shows the step failure again, alone, once the status reads', async () => {
    let reads = 0;
    handlers.getSeedStatus = async () => {
      reads += 1;
      return reads === 2
        ? { ok: false, code: 'transient', message: READ_FAILED }
        : { ok: true, data: status({ state: 'loaded', target: TARGET, startedByYou: true }) };
    };
    handlers.removeStep = async () => ({ ok: false, code: 'transient', message: STEP_FAILED });
    const r = await mount(renderedPage());
    await press(buttonLabelled(r, 'Remove demo data'));
    expect(byTag(r, 'notice')).toHaveLength(1);
    await press(buttonLabelled(r, 'Try again'));
    expect(byTag(r, 'notice')).toHaveLength(1);
    expect(noticeOf(r)).toMatchObject({ appearance: 'error', text: STEP_FAILED });
    expect(buttonLabelled(r, 'Try again')).toBeUndefined();
  });
});

describe('demo data page: a refused step is a warning, a failed step is an error', () => {
  const refusals = [
    ['organization already exists', 'seedStep', 'blocked', seedOrganizationExists('Acme Analytics [demo]')],
    ['markers rejected', 'seedStep', 'blocked', SEED_MARKERS_REJECTED],
    ['Jira Service Management missing', 'seedStep', 'blocked', REQUIRES_JSM],
    ['no eligible service desk', 'seedStep', 'blocked', NO_REQUEST_TYPE],
    ['project not visible on load', 'seedStep', 'project-not-visible', seedProjectNotVisible('ITS')],
    ['project not visible on remove', 'removeStep', 'project-not-visible', seedProjectNotVisible('ITS')],
    ['another load running', 'seedStep', 'busy', SEED_BUSY],
    ['another removal running', 'removeStep', 'busy', SEED_BUSY],
    ['removal in progress', 'seedStep', 'removing', SEED_REMOVING],
    ['started by another admin', 'seedStep', 'other-admin', SEED_OTHER_ADMIN],
  ] as const;

  it.each(refusals)('%s: one amber notice with its own text', async (_kind, step, phase, text) => {
    handlers.getSeedStatus = async () => ({ ok: true, data: status({ state: 'loaded', target: TARGET, startedByYou: true }) });
    handlers[step] = async () => progress('refused', text, phase);
    const r = await mount(renderedPage());
    await press(buttonLabelled(r, step === 'seedStep' ? 'Load demo data' : 'Remove demo data'));
    expect(byTag(r, 'notice').map((n) => [n.props.appearance, n.props.title])).toEqual([['warning', 'Not completed']]);
    expect(noticeOf(r)?.text).toBe(text);
  });

  it('a failed step, with the status read working again, is one red notice', async () => {
    handlers.seedStep = async () => ({ ok: false, code: 'unexpected', message: 'Loading demo data failed. Try again.' });
    const r = await mount(renderedPage());
    await press(buttonLabelled(r, 'Load demo data'));
    expect(byTag(r, 'notice').map((n) => [n.props.appearance, n.props.title])).toEqual([['error', 'Something went wrong']]);
  });

  it('a failed step followed by a failed status read is still one red notice', async () => {
    let reads = 0;
    handlers.getSeedStatus = async () => {
      reads += 1;
      return reads === 1 ? { ok: true, data: status() } : { ok: false, code: 'unexpected', message: 'Reading failed.' };
    };
    handlers.seedStep = async () => ({ ok: false, code: 'transient', message: 'Loading demo data failed. Try again.' });
    const r = await mount(renderedPage());
    await press(buttonLabelled(r, 'Load demo data'));
    expect(byTag(r, 'notice').map((n) => n.props.appearance)).toEqual(['error']);
  });

  it('a blocked status read and a refused step name the same wording in amber, once', async () => {
    const text = seedOrganizationExists('Acme Analytics [demo]');
    handlers.seedStep = async () => progress('refused', text, 'blocked');
    handlers.getSeedStatus = async () => ({ ok: true, data: status() });
    const r = await mount(renderedPage());
    await press(buttonLabelled(r, 'Load demo data'));
    expect(byTag(r, 'notice').map((n) => n.props.appearance)).toEqual(['warning']);
  });
});

describe('demo data page: blocked outcomes show their text once (AC-75, AC-81, AC-82)', () => {
  const blockedStatus = (message: string): SeedStatusView =>
    status({
      state: 'partial',
      target: TARGET,
      startedByYou: true,
      blockedReason: message,
      created: { bug: 'PLAT-1', linked: [], unlinked: [], organizations: [] },
    });
  const countOf = (r: Awaited<ReturnType<typeof mount>>, text: string) => textsOf(r).filter((t) => t === text).length;

  it('AC-81: an organization-exists refusal shows its text once, Load disabled, Remove enabled', async () => {
    const text = seedOrganizationExists('Acme Analytics [demo]');
    handlers.getSeedStatus = async () => ({ ok: true, data: status({ state: 'partial', target: TARGET, startedByYou: true }) });
    handlers.seedStep = async () => ({
      ok: true,
      data: { done: true, phase: 'blocked', message: text, outcome: 'refused', status: blockedStatus(text) },
    });
    const r = await mount(renderedPage());
    await press(buttonLabelled(r, 'Load demo data'));
    expect(countOf(r, text)).toBe(1);
    expect(byTag(r, 'notice')).toHaveLength(1);
    expect(buttonLabelled(r, 'Load demo data')?.props.isDisabled).toBe(true);
    expect(buttonLabelled(r, 'Remove demo data')?.props.isDisabled).toBe(false);
  });

  it('AC-75 / AC-81: a blocked status read shows the reason once as a titled warning, not an error', async () => {
    const text = seedOrganizationExists('Acme Analytics [demo]');
    handlers.getSeedStatus = async () => ({ ok: true, data: blockedStatus(text) });
    const r = await mount(renderedPage());
    expect(countOf(r, text)).toBe(1);
    expect(byTag(r, 'notice').map((n) => [n.props.appearance, n.props.title])).toEqual([
      ['warning', 'Demo data cannot be loaded yet'],
    ]);
    expect(buttonLabelled(r, 'Load demo data')?.props.isDisabled).toBe(true);
    expect(buttonLabelled(r, 'Remove demo data')?.props.isDisabled).toBe(false);
  });

  it('AC-75: markers-rejected text is shown once with Load disabled and Remove enabled', async () => {
    handlers.getSeedStatus = async () => ({ ok: true, data: blockedStatus(SEED_MARKERS_REJECTED) });
    const r = await mount(renderedPage());
    expect(countOf(r, SEED_MARKERS_REJECTED)).toBe(1);
    expect(noticeOf(r)).toMatchObject({ appearance: 'warning', title: 'Demo data cannot be loaded yet' });
    expect(buttonLabelled(r, 'Load demo data')?.props.isDisabled).toBe(true);
    expect(buttonLabelled(r, 'Remove demo data')?.props.isDisabled).toBe(false);
  });

  it('AC-82: a project that is no longer visible is named once and Remove stays available', async () => {
    const text = seedProjectNotVisible('ITS');
    handlers.getSeedStatus = async () => ({ ok: true, data: status({ state: 'loaded', target: TARGET, startedByYou: true }) });
    handlers.removeStep = async () => ({
      ok: true,
      data: {
        done: true,
        phase: 'project-not-visible',
        message: text,
        outcome: 'refused',
        status: status({ state: 'loaded', target: TARGET, startedByYou: true }),
      },
    });
    const r = await mount(renderedPage());
    await press(buttonLabelled(r, 'Remove demo data'));
    expect(countOf(r, text)).toBe(1);
    expect(byTag(r, 'notice')).toHaveLength(1);
    expect(buttonLabelled(r, 'Remove demo data')?.props.isDisabled).toBe(false);
  });

  it('lists the organization that was found but not deleted', async () => {
    handlers.getSeedStatus = async () => ({
      ok: true,
      data: { ...blockedStatus(seedOrganizationExists('Acme Analytics [demo]')), foundNotDeleted: ['Acme Analytics [demo]'] },
    });
    const r = await mount(renderedPage());
    expect(textsOf(r)).toContain('Found, not deleted: Acme Analytics [demo]');
  });
});

describe('demo data page: sample bug priority and hidden SLAs (AC-69, AC-70, AC-74)', () => {
  const WARNING = 'Your project would not let us set priority Low; the sample bug has priority Medium.';
  const loaded = (extra: Partial<SeedStatusView>): SeedStatusView =>
    status({
      state: 'loaded',
      target: TARGET,
      startedByYou: true,
      created: { bug: 'PLAT-1', linked: ['ITS-1'], unlinked: [], organizations: [] },
      ...extra,
    });

  it('AC-69: shows the priority name after a load and no warning when it is Low-equivalent', async () => {
    handlers.getSeedStatus = async () => ({ ok: true, data: status() });
    handlers.seedStep = async () => ({
      ok: true,
      data: {
        done: true,
        phase: 'done',
        message: 'Demo data loaded.',
        outcome: 'success',
        status: loaded({ bugPriority: { name: 'Low', lowEquivalent: true } }),
      },
    });
    const r = await mount(renderedPage());
    await press(buttonLabelled(r, 'Load demo data'));
    expect(textsOf(r)).toContain('Sample bug priority: Low');
    expect(textsOf(r).some((t) => t.includes('would not let us set priority Low'))).toBe(false);
  });

  it('AC-70: shows the priority and a titled warning when it is not Low-equivalent', async () => {
    handlers.getSeedStatus = async () => ({ ok: true, data: loaded({ bugPriority: { name: 'Medium', lowEquivalent: false } }) });
    const r = await mount(renderedPage());
    expect(textsOf(r)).toContain('Sample bug priority: Medium');
    expect(textsOf(r).filter((t) => t === WARNING)).toHaveLength(1);
    expect(byTag(r, 'notice').map((n) => [n.props.appearance, n.props.title])).toEqual([
      ['warning', 'Sample bug priority is not Low'],
    ]);
  });

  it('AC-70: right after a load the warning appears once, in the step notice, not again as a separate notice', async () => {
    handlers.seedStep = async () => ({
      ok: true,
      data: {
        done: true,
        phase: 'done',
        message: WARNING,
        outcome: 'warning',
        status: loaded({ bugPriority: { name: 'Medium', lowEquivalent: false } }),
      },
    });
    const r = await mount(renderedPage());
    await press(buttonLabelled(r, 'Load demo data'));
    expect(textsOf(r).filter((t) => t === WARNING)).toHaveLength(1);
    expect(byTag(r, 'notice').map((n) => n.props.title)).toEqual(['Completed with items to review']);
  });

  it('shows neither line for an older ledger without a recorded priority', async () => {
    handlers.getSeedStatus = async () => ({ ok: true, data: loaded({}) });
    const r = await mount(renderedPage());
    expect(textsOf(r)).toContain('Bug: PLAT-1');
    expect(textsOf(r).some((t) => t.includes('priority'))).toBe(false);
  });

  it('AC-74: the observed SLA line counts SLAs the viewer cannot see, only when above zero', async () => {
    const sla = { breached: 1, nearBreach: 0, onTrack: 1, paused: 0, noSla: 1 };
    handlers.getSeedStatus = async () => ({ ok: true, data: loaded({ observedSla: { ...sla, notVisible: 2 } }) });
    const withHidden = await mount(renderedPage());
    expect(textsOf(withHidden)).toContain(
      'Observed SLA states: 1 breached, 0 near breach, 1 on track, 0 paused, 1 no SLA, 2 SLA not visible',
    );

    handlers.getSeedStatus = async () => ({ ok: true, data: loaded({ observedSla: sla }) });
    const older = await mount(renderedPage());
    expect(textsOf(older)).toContain('Observed SLA states: 1 breached, 0 near breach, 1 on track, 0 paused, 1 no SLA');
  });
});

describe('demo data page: partial load (AC-35, AC-36, AC-37)', () => {
  it('started by you: shows the projects, hides the pickers, and loads again with no picks', async () => {
    handlers.getSeedStatus = async () => ({ ok: true, data: status({ state: 'partial', target: TARGET, startedByYou: true }) });
    const r = await mount(renderedPage());
    expect(textsOf(r)).toContain('Uses IT Support (ITS) and Platform (PLAT).');
    expect(textsOf(r)).toContain('Load again to finish it, or remove it.');
    expect(byTag(r, 'select')).toHaveLength(0);
    expect(buttonLabelled(r, 'Load demo data')?.props.isDisabled).toBe(false);
    expect(buttonLabelled(r, 'Remove demo data')?.props.isDisabled).toBe(false);

    await press(buttonLabelled(r, 'Load demo data'));
    expect(calls('seedStep').map((c) => c[1])).toEqual([{}]);
  });

  it('started by another admin: Load is disabled with the reason as text, Remove still works', async () => {
    handlers.getSeedStatus = async () => ({ ok: true, data: status({ state: 'partial', target: TARGET, startedByYou: false }) });
    const r = await mount(renderedPage());
    expect(textsOf(r)).toContain('Uses IT Support (ITS) and Platform (PLAT).');
    expect(textsOf(r).join(' ')).toContain('Only the administrator who started this load can finish it.');
    expect(textsOf(r).join(' ')).toContain('Remove demo data works for any Jira administrator.');
    expect(byTag(r, 'select')).toHaveLength(0);
    expect(buttonLabelled(r, 'Load demo data')?.props.isDisabled).toBe(true);
    expect(buttonLabelled(r, 'Remove demo data')?.props.isDisabled).toBe(false);

    await press(buttonLabelled(r, 'Remove demo data'));
    expect(calls('removeStep')).toHaveLength(1);
  });

  it('no load recorded: shows the pickers and sends both picks', async () => {
    const r = await mount(renderedPage());
    expect(byTag(r, 'select')).toHaveLength(2);
    await press(buttonLabelled(r, 'Load demo data'));
    expect(calls('seedStep').map((c) => c[1])).toEqual([{ serviceDeskId: '10', engineeringProjectKey: 'PLAT' }]);
  });

  it('loaded: shows the projects the demo data lives in, without pickers', async () => {
    handlers.getSeedStatus = async () => ({ ok: true, data: status({ state: 'loaded', target: TARGET, startedByYou: false }) });
    const r = await mount(renderedPage());
    expect(textsOf(r)).toContain('Uses IT Support (ITS) and Platform (PLAT).');
    expect(byTag(r, 'select')).toHaveLength(0);
  });
});

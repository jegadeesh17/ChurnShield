import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminResult } from '../../../src/resolvers/admin';
import type { SeedProgress, SeedStatusView } from '../../../src/services/seeder/seeder';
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
    ['refused', 'error', 'Not completed', 'Another demo data operation is running. Try again in a minute.'],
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
    expect(notice?.appearance).toBe('error');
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

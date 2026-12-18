import type React from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeImpact, type ImpactRequest } from '../../../src/domain/impact';
import type { PanelResult } from '../../../src/services/impact-service';
import { buttonLabelled, byTag, mount, renderedPage, settle, textOf, textsOf } from './forge-ui-stub';

const bridge = vi.hoisted(() => ({ invoke: vi.fn(), getContext: vi.fn(), isEnabled: vi.fn(), open: vi.fn() }));

vi.mock('@forge/react', async () => {
  const stub = (await import('./forge-ui-stub')).forgeReactStub;
  const React = await import('react');
  return {
    ...stub,
    DynamicTable: () => React.createElement('table'),
    Lozenge: ({ children, ...props }: { children?: React.ReactNode } & Record<string, unknown>) =>
      React.createElement('lozenge', props, children),
  };
});
vi.mock('@forge/bridge', () => ({
  invoke: bridge.invoke,
  view: { getContext: bridge.getContext },
  rovo: { isEnabled: bridge.isEnabled, open: bridge.open },
}));

const NOW = Date.UTC(2026, 11, 15, 10, 0, 0);
const POINTER = 'Select "Find hidden matches" below to look for requests that describe the same problem.';
const PLAIN = 'No customer requests are linked to this bug yet.';
const TRUNCATED =
  'Some linked items are not included: the figures cover at most 50 customer requests among the first 200 linked work items.';

const req = (key: string, extra: Partial<ImpactRequest> = {}): ImpactRequest => ({
  key,
  statusCategory: 'new',
  sla: { kind: 'none' },
  organizations: [],
  ...extra,
});

const result = (requests: ImpactRequest[], truncated = false): PanelResult => ({
  state: 'ok',
  bugKey: 'ENG-1',
  priorityName: 'Low',
  impact: computeImpact({ evaluatedAtMs: NOW, bugPriorityName: 'Low', bugPriorityId: null, requests }),
  evaluatedAt: new Date(NOW).toISOString(),
  truncated,
});

let panel: PanelResult;

beforeAll(async () => {
  await import('../../../src/frontend/panel');
});

beforeEach(() => {
  panel = result([]);
  bridge.invoke.mockReset().mockImplementation(async () => panel);
  bridge.getContext.mockReset().mockResolvedValue({ extension: { issue: { key: 'ENG-1' } } });
  bridge.isEnabled.mockReset().mockResolvedValue(true);
  bridge.open.mockReset().mockResolvedValue(undefined);
});

const emptyNotice = (r: Awaited<ReturnType<typeof mount>>) => byTag(r, 'notice')[0];
const noticeTexts = (r: Awaited<ReturnType<typeof mount>>) =>
  emptyNotice(r)
    .findAll((n) => n.type === 'text')
    .map(textOf);

describe('panel empty state points to Find hidden matches only when it is there (AC-45)', () => {
  it('Rovo available: the empty state names the button below it', async () => {
    const r = await mount(renderedPage());
    expect(emptyNotice(r).props.title).toBe('No linked customer requests');
    expect(noticeTexts(r)).toEqual([POINTER]);
    expect(buttonLabelled(r, 'Find hidden matches')).toBeDefined();
  });

  it('Rovo unavailable: the empty state says only that nothing is linked, and no button is offered', async () => {
    bridge.isEnabled.mockResolvedValue(false);
    const r = await mount(renderedPage());
    expect(noticeTexts(r)).toEqual([PLAIN]);
    expect(buttonLabelled(r, 'Find hidden matches')).toBeUndefined();
  });

  it('Rovo check fails: the button and the manual route stay, so the empty state names the button', async () => {
    bridge.isEnabled.mockRejectedValue(new Error('bridge failed'));
    const r = await mount(renderedPage());
    expect(noticeTexts(r)).toEqual([POINTER]);
    expect(buttonLabelled(r, 'Find hidden matches')).toBeDefined();
  });

  it('shows the neutral text, never the pointer, until Rovo availability is known', async () => {
    let answer: (enabled: boolean) => void = () => undefined;
    bridge.isEnabled.mockReturnValue(new Promise<boolean>((resolve) => (answer = resolve)));
    const r = await mount(renderedPage());
    expect(noticeTexts(r)).toEqual([PLAIN]);
    expect(buttonLabelled(r, 'Find hidden matches')).toBeUndefined();

    answer(true);
    await settle();
    expect(noticeTexts(r)).toEqual([POINTER]);
    expect(buttonLabelled(r, 'Find hidden matches')).toBeDefined();
  });

  it('says only that nothing is linked when the work item key is unknown, because no button is shown', async () => {
    bridge.getContext.mockResolvedValue({ extension: {} });
    const r = await mount(renderedPage());
    expect(noticeTexts(r)).toEqual([PLAIN]);
  });

  it('keeps the resolved count for all-resolved requests and adds no pointer', async () => {
    panel = result([req('SUP-1', { statusCategory: 'done' })]);
    const r = await mount(renderedPage());
    expect(emptyNotice(r).props.title).toBe('No open customer requests');
    expect(noticeTexts(r)).toEqual(['1 resolved linked request']);
  });
});

describe('panel shows the truncation note in the empty states too (AC-88)', () => {
  it('no linked requests: the note sits in the empty state under its detail', async () => {
    panel = result([], true);
    const r = await mount(renderedPage());
    expect(noticeTexts(r)).toEqual([POINTER, TRUNCATED]);
    expect(textsOf(r).filter((t) => t === TRUNCATED)).toHaveLength(1);
  });

  it('only resolved requests: the note sits in the empty state under the resolved count', async () => {
    panel = result([req('SUP-1', { statusCategory: 'done' })], true);
    const r = await mount(renderedPage());
    expect(noticeTexts(r)).toEqual(['1 resolved linked request', TRUNCATED]);
  });

  it('shows no note when nothing was left out', async () => {
    const r = await mount(renderedPage());
    expect(textsOf(r).some((t) => t.startsWith('Some linked items are not included'))).toBe(false);
  });

  it('with open requests the note is shown once, directly under the Why line', async () => {
    panel = result([req('SUP-1'), req('SUP-2')], true);
    const r = await mount(renderedPage());
    const texts = textsOf(r);
    expect(texts.filter((t) => t === TRUNCATED)).toHaveLength(1);
    const why = texts.findIndex((t) => t.startsWith('Why '));
    expect(why).toBeGreaterThanOrEqual(0);
    expect(texts[why + 1]).toBe(TRUNCATED);
  });
});

describe('panel states that carry no figures', () => {
  it('shows no empty state and no Find hidden matches control for a work item the user cannot view', async () => {
    panel = { state: 'not-visible' } as PanelResult;
    const r = await mount(renderedPage());
    expect(byTag(r, 'notice')).toHaveLength(1);
    expect(noticeTexts(r)).toEqual(['You cannot view this work item.']);
    expect(buttonLabelled(r, 'Find hidden matches')).toBeUndefined();
  });
});

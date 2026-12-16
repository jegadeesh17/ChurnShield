import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FindMatches, useFindMatchesState } from '../../../src/frontend/components/FindMatches';
import { findMatchesPrompt } from '../../../src/frontend/view-model';
import { buttonLabelled, byTag, mount, press, settle, textOf, textsOf } from './forge-ui-stub';

const bridge = vi.hoisted(() => ({ getContext: vi.fn(), isEnabled: vi.fn(), open: vi.fn() }));

vi.mock('@forge/react', async () => (await import('./forge-ui-stub')).forgeReactStub);
vi.mock('@forge/bridge', () => ({
  view: { getContext: bridge.getContext },
  rovo: { isEnabled: bridge.isEnabled, open: bridge.open },
}));

const UNAVAILABLE = 'Rovo is not available for you on this site. Find hidden matches needs Rovo.';

/** The panel owns the state so the empty state can read it too; this stands in for the panel. */
const Harness = () => React.createElement(FindMatches, { state: useFindMatchesState() });

beforeEach(() => {
  bridge.getContext.mockReset().mockResolvedValue({ extension: { issue: { key: 'ENG-42' } } });
  bridge.isEnabled.mockReset().mockResolvedValue(true);
  bridge.open.mockReset().mockResolvedValue(undefined);
});

describe('FindMatches (AC-43)', () => {
  it('rovo.isEnabled true: shows the button and the helper text, and no manual instruction', async () => {
    const r = await mount(React.createElement(Harness));
    expect(buttonLabelled(r, 'Find hidden matches')).toBeDefined();
    expect(textsOf(r)).toEqual(['Opens Rovo chat. Requires Rovo.']);
    expect(byTag(r, 'codeblock')).toHaveLength(0);
  });

  it('shows no button, only a checking text, before rovo.isEnabled answers', async () => {
    let answer: (enabled: boolean) => void = () => undefined;
    bridge.isEnabled.mockReturnValue(new Promise<boolean>((resolve) => (answer = resolve)));
    const r = await mount(React.createElement(Harness));
    expect(byTag(r, 'button')).toHaveLength(0);
    expect(textsOf(r)).toEqual(['Checking whether Rovo is available.']);

    answer(true);
    await settle();
    expect(buttonLabelled(r, 'Find hidden matches')).toBeDefined();
  });

  it('rovo.isEnabled false: says Rovo is not available, with no button and no Open Rovo chat instruction', async () => {
    bridge.isEnabled.mockResolvedValue(false);
    const r = await mount(React.createElement(Harness));
    expect(byTag(r, 'button')).toHaveLength(0);
    expect(byTag(r, 'codeblock')).toHaveLength(0);
    expect(textsOf(r)).toEqual([UNAVAILABLE]);
    expect(textsOf(r).join(' ')).not.toContain('Open Rovo chat');
  });

  it('rovo.isEnabled rejects: keeps the button and the manual route, because Rovo may still work', async () => {
    bridge.isEnabled.mockRejectedValue(new Error('bridge failed'));
    const r = await mount(React.createElement(Harness));
    expect(buttonLabelled(r, 'Find hidden matches')).toBeDefined();
    expect(textsOf(r)).toContain('Open Rovo chat, choose ChurnShield, and paste:');
    expect(textsOf(r)).not.toContain(UNAVAILABLE);
  });

  it('rovo.open rejects: keeps the button and shows the manual instruction with the prompt for this bug', async () => {
    bridge.open.mockRejectedValue(new Error('not allowed'));
    const r = await mount(React.createElement(Harness));
    await press(buttonLabelled(r, 'Find hidden matches'));
    expect(bridge.open).toHaveBeenCalledWith(expect.objectContaining({ prompt: findMatchesPrompt('ENG-42') }));
    expect(buttonLabelled(r, 'Find hidden matches')).toBeDefined();
    expect(textsOf(r)).toContain('Open Rovo chat, choose ChurnShield, and paste:');
    expect(byTag(r, 'codeblock').map((n) => n.props.text)).toEqual([findMatchesPrompt('ENG-42')]);
  });

  it('rovo.open succeeds: shows no manual instruction', async () => {
    const r = await mount(React.createElement(Harness));
    await press(buttonLabelled(r, 'Find hidden matches'));
    expect(bridge.open).toHaveBeenCalledTimes(1);
    expect(byTag(r, 'codeblock')).toHaveLength(0);
  });

  it('shows nothing when the work item key is not available', async () => {
    bridge.getContext.mockResolvedValue({ extension: {} });
    const r = await mount(React.createElement(Harness));
    expect(r.root.children.map(textOf).join('')).toBe('');
    expect(byTag(r, 'button')).toHaveLength(0);
  });
});

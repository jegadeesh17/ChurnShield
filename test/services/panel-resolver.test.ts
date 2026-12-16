import { afterEach, describe, expect, it, vi } from 'vitest';
import { NEEDS_AUTHENTICATION_ERR } from '@forge/api/out/api/errors';
import { InMemoryJiraJsm } from '../../src/adapters/fake/jira-jsm-fake';
import { getImpact, type PanelDeps } from '../../src/resolvers/panel';
import { BUG_KEY, SCENARIOS } from '../contract/scenarios';

const NOW = Date.UTC(2026, 11, 15, 10, 0, 0);

const contextFor = (key: string) => ({ extension: { issue: { key } } });

const depsWith = (port: InMemoryJiraJsm): PanelDeps => ({ createPort: () => port, clock: () => NOW });

afterEach(() => vi.restoreAllMocks());

function consentError(): Error {
  const err = new Error('needs authentication');
  err.name = NEEDS_AUTHENTICATION_ERR;
  return err;
}

describe('panel resolver', () => {
  it('builds the impact for the issue key from the Forge context (AC-1)', async () => {
    const port = new InMemoryJiraJsm(structuredClone(SCENARIOS['three-linked']));
    const result = await getImpact({ context: contextFor(BUG_KEY) }, depsWith(port));
    if (result.state !== 'ok') throw new Error(`expected ok, got ${result.state}`);
    expect(result.bugKey).toBe(BUG_KEY);
    expect(result.impact.openCount).toBe(3);
    expect(result.evaluatedAt).toBe(new Date(NOW).toISOString());
  });

  it('ignores any key or other field sent by the client', async () => {
    const port = new InMemoryJiraJsm(structuredClone(SCENARIOS['three-linked']));
    const getBug = vi.spyOn(port, 'getBug');
    const request = {
      context: contextFor(BUG_KEY),
      payload: { issueKey: 'SUP-1', bugKey: 'SUP-1', key: 'SUP-1', context: contextFor('SUP-1') },
    };
    const result = await getImpact(request, depsWith(port));
    expect(result.state).toBe('ok');
    expect(getBug).toHaveBeenCalledTimes(1);
    expect(getBug).toHaveBeenCalledWith(BUG_KEY);
    if (result.state === 'ok') expect(result.bugKey).toBe(BUG_KEY);
  });

  it('returns a fixed retryable error when the adapter factory throws', async () => {
    const deps: PanelDeps = {
      createPort: () => {
        throw new Error('secret body from Jira: customer@example.com');
      },
      clock: () => NOW,
    };
    const result = await getImpact({ context: contextFor(BUG_KEY) }, deps);
    expect(result).toEqual({
      state: 'error',
      retryable: true,
      message: 'Could not load customer requests. Try again.',
    });
  });

  it('returns the fixed error state when the context has no issue key', async () => {
    const port = new InMemoryJiraJsm(structuredClone(SCENARIOS['three-linked']));
    const result = await getImpact({ context: {} }, depsWith(port));
    expect(result.state).toBe('error');
    expect(port.callLog).toEqual([]);
  });

  it('never echoes a Jira failure message', async () => {
    const port = new InMemoryJiraJsm(structuredClone(SCENARIOS['three-linked']));
    port.failNext('getBug', new Error('Jira said: reporter jane@example.com'));
    const result = await getImpact({ context: contextFor(BUG_KEY) }, depsWith(port));
    expect(JSON.stringify(result)).not.toContain('jane@example.com');
    expect(result.state).toBe('error');
  });

  it('AC-66: rethrows the consent error from the adapter factory and does not log it', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = consentError();
    const deps: PanelDeps = {
      createPort: () => {
        throw err;
      },
      clock: () => NOW,
    };
    await expect(getImpact({ context: contextFor(BUG_KEY) }, deps)).rejects.toBe(err);
    expect(log).not.toHaveBeenCalled();
  });

  it('RC-01: any other error still returns the fixed retryable message', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const port = new InMemoryJiraJsm(structuredClone(SCENARIOS['three-linked']));
    const err = new Error('NEEDS_AUTHENTICATION_ERR');
    port.failNext('getBug', err);
    const result = await getImpact({ context: contextFor(BUG_KEY) }, depsWith(port));
    expect(result).toEqual({
      state: 'error',
      retryable: true,
      message: 'Could not load customer requests. Try again.',
    });
  });
});

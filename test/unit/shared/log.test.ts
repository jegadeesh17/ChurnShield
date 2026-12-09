import { afterEach, describe, expect, it, vi } from 'vitest';
import { logEvent } from '../../../src/shared/log';

afterEach(() => vi.restoreAllMocks());

describe('logEvent', () => {
  it('writes one JSON line with only the allowed fields', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    logEvent('api.error', { code: 'transient', status: 503, count: 2, durationMs: 10, issueKey: 'ABC-1' });
    expect(spy).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(spy.mock.calls[0][0] as string);
    expect(parsed).toEqual({ event: 'api.error', code: 'transient', status: 503, count: 2, durationMs: 10, issueKey: 'ABC-1' });
  });

  it('omits fields that were not given', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    logEvent('panel.error');
    expect(JSON.parse(spy.mock.calls[0][0] as string)).toEqual({ event: 'panel.error' });
  });

  it('does not compile with free-text fields', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    // @ts-expect-error name is not an allowed field
    logEvent('api.error', { name: 'Jane Customer' });
    // @ts-expect-error free text is not an ErrorCode
    logEvent('api.error', { code: 'jane@example.com' });
    for (const call of spy.mock.calls) expect(call[0]).not.toContain('Jane');
  });
});

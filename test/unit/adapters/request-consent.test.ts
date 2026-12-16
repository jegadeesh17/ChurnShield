import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({ requestJira: vi.fn() }));

vi.mock('@forge/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@forge/api')>();
  return { ...actual, default: { asUser: vi.fn(() => ({ requestJira: hoisted.requestJira })) } };
});
vi.mock('../../../src/shared/log', () => ({ logEvent: vi.fn() }));

import { NEEDS_AUTHENTICATION_ERR } from '@forge/api/out/api/errors';
import { route } from '@forge/api';
import { request } from '../../../src/adapters/live/request';
import {
  ApiError,
  NotVisibleError,
  TransientApiError,
  isNeedsAuthentication,
  rethrowIfNeedsAuthentication,
} from '../../../src/ports/jira-jsm';
import * as errors from '../../../src/ports/errors';
import { logEvent } from '../../../src/shared/log';

const path = route`/rest/api/3/issue/SUP-1`;

function consentError(): Error {
  const err = new Error('needs authentication');
  err.name = NEEDS_AUTHENTICATION_ERR;
  return err;
}

const respond = (status: number): Response => new Response('{}', { status });

beforeEach(() => {
  hoisted.requestJira.mockReset();
  vi.mocked(logEvent).mockClear();
});
afterEach(() => vi.useRealTimers());

describe('isNeedsAuthentication', () => {
  it('is true only for an error named with the platform constant', () => {
    expect(isNeedsAuthentication(consentError())).toBe(true);
    expect(isNeedsAuthentication({ name: NEEDS_AUTHENTICATION_ERR })).toBe(true);
  });

  it('is false for null, undefined, strings and ordinary errors', () => {
    expect(isNeedsAuthentication(null)).toBe(false);
    expect(isNeedsAuthentication(undefined)).toBe(false);
    expect(isNeedsAuthentication(NEEDS_AUTHENTICATION_ERR)).toBe(false);
    expect(isNeedsAuthentication('boom')).toBe(false);
    expect(isNeedsAuthentication(new Error('boom'))).toBe(false);
    expect(isNeedsAuthentication(new TransientApiError())).toBe(false);
    expect(isNeedsAuthentication({ name: 'NEEDS_AUTHENTICATION' })).toBe(false);
  });
});

describe('rethrowIfNeedsAuthentication', () => {
  it('throws the same object for the consent error', () => {
    const err = consentError();
    let thrown: unknown;
    try {
      rethrowIfNeedsAuthentication(err);
    } catch (caught) {
      thrown = caught;
    }
    expect(thrown).toBe(err);
  });

  it('returns for every other value', () => {
    expect(() => rethrowIfNeedsAuthentication(new Error('boom'))).not.toThrow();
    expect(() => rethrowIfNeedsAuthentication(undefined)).not.toThrow();
    expect(() => rethrowIfNeedsAuthentication('x')).not.toThrow();
  });

  it('is re-exported from the Jira port module', () => {
    expect(isNeedsAuthentication).toBe(errors.isNeedsAuthentication);
    expect(rethrowIfNeedsAuthentication).toBe(errors.rethrowIfNeedsAuthentication);
  });
});

describe('request helper', () => {
  it('AC-66: rethrows the consent error unchanged and does not log it', async () => {
    const err = consentError();
    hoisted.requestJira.mockRejectedValue(err);
    await expect(request(path)).rejects.toBe(err);
    expect(hoisted.requestJira).toHaveBeenCalledTimes(1);
    expect(logEvent).not.toHaveBeenCalled();
  });

  it('returns a successful response as it is', async () => {
    const ok = respond(200);
    hoisted.requestJira.mockResolvedValue(ok);
    await expect(request(path)).resolves.toBe(ok);
  });

  describe('RC-01: every other failure keeps its mapping', () => {
    const statusCases: { name: string; statuses: number[]; expected: new (...args: never[]) => Error; calls: number }[] = [
      { name: '403', statuses: [403], expected: NotVisibleError, calls: 1 },
      { name: '404', statuses: [404], expected: NotVisibleError, calls: 1 },
      { name: '429 after one retry', statuses: [429, 429], expected: TransientApiError, calls: 2 },
      { name: '500', statuses: [500], expected: TransientApiError, calls: 1 },
      { name: '400', statuses: [400], expected: ApiError, calls: 1 },
    ];

    for (const c of statusCases) {
      it(`maps ${c.name} to ${c.expected.name}`, async () => {
        vi.useFakeTimers();
        for (const status of c.statuses) hoisted.requestJira.mockResolvedValueOnce(respond(status));
        const settled = request(path).then(
          () => undefined,
          (error: unknown) => error,
        );
        await vi.runAllTimersAsync();
        const error = await settled;
        expect(error).toBeInstanceOf(c.expected);
        expect(hoisted.requestJira).toHaveBeenCalledTimes(c.calls);
        expect(logEvent).not.toHaveBeenCalled();
      });
    }

    it('keeps the status on ApiError', async () => {
      hoisted.requestJira.mockResolvedValueOnce(respond(400));
      await expect(request(path)).rejects.toMatchObject({ name: 'ApiError', status: 400 });
    });

    it('maps the 10 s timeout to TransientApiError', async () => {
      vi.useFakeTimers();
      hoisted.requestJira.mockReturnValue(new Promise(() => {}));
      const settled = request(path).then(
        () => undefined,
        (error: unknown) => error,
      );
      await vi.advanceTimersByTimeAsync(10_000);
      const error = await settled;
      expect(error).toBeInstanceOf(TransientApiError);
      expect((error as Error).message).toBe('timeout');
    });

    it('maps a network error to TransientApiError', async () => {
      hoisted.requestJira.mockRejectedValue(new TypeError('fetch failed'));
      const error = await request(path).then(
        () => undefined,
        (caught: unknown) => caught,
      );
      expect(error).toBeInstanceOf(TransientApiError);
      expect((error as Error).message).toBe('network failure');
    });

    it('maps a thrown plain string to TransientApiError', async () => {
      hoisted.requestJira.mockRejectedValue('boom');
      await expect(request(path)).rejects.toBeInstanceOf(TransientApiError);
    });
  });
});

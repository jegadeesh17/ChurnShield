import { describe, expect, it } from 'vitest';
import { parseSla } from '../../../src/adapters/live/jira-jsm-live';

const FETCHED_AT = Date.UTC(2026, 11, 15, 10);
const HOUR = 60 * 60 * 1000;

interface CycleOptions {
  breached?: boolean;
  paused?: boolean;
  breachAtMs?: number;
  remainingMs?: number;
}

const metric = (name: string, cycle?: CycleOptions) => ({
  id: name,
  name,
  completedCycles: [],
  ...(cycle
    ? {
        ongoingCycle: {
          breached: cycle.breached ?? false,
          paused: cycle.paused ?? false,
          ...(cycle.breachAtMs !== undefined ? { breachTime: { epochMillis: cycle.breachAtMs } } : {}),
          ...(cycle.remainingMs !== undefined ? { remainingTime: { millis: cycle.remainingMs } } : {}),
        },
      }
    : {}),
});

const body = (...values: unknown[]) => ({ size: values.length, values });

describe('parseSla', () => {
  it('returns none when no metric has an ongoing cycle', () => {
    expect(parseSla(body(metric('a'), metric('b')), FETCHED_AT)).toEqual({ kind: 'none' });
  });

  it('returns none when there are no metrics or the body is not an object', () => {
    expect(parseSla(body(), FETCHED_AT)).toEqual({ kind: 'none' });
    expect(parseSla(null, FETCHED_AT)).toEqual({ kind: 'none' });
    expect(parseSla({ values: 'x' }, FETCHED_AT)).toEqual({ kind: 'none' });
  });

  it('returns breached when an ongoing cycle reports breached', () => {
    const snapshot = parseSla(body(metric('a', { breached: true, remainingMs: -HOUR })), FETCHED_AT);
    expect(snapshot).toEqual({ kind: 'breached' });
  });

  it('returns breached when one cycle is breached and another is running or paused', () => {
    const snapshot = parseSla(
      body(
        metric('a', { breachAtMs: FETCHED_AT + HOUR }),
        metric('b', { paused: true }),
        metric('c', { breached: true }),
      ),
      FETCHED_AT,
    );
    expect(snapshot).toEqual({ kind: 'breached' });
  });

  it('returns running with the breach time of the ongoing cycle', () => {
    const snapshot = parseSla(body(metric('a', { breachAtMs: FETCHED_AT + 2 * HOUR })), FETCHED_AT);
    expect(snapshot).toEqual({ kind: 'running', breachAtMs: FETCHED_AT + 2 * HOUR });
  });

  it('returns running with the earliest breach time among several running cycles', () => {
    const snapshot = parseSla(
      body(
        metric('a', { breachAtMs: FETCHED_AT + 9 * HOUR }),
        metric('b', { breachAtMs: FETCHED_AT + 3 * HOUR }),
        metric('c', { breachAtMs: FETCHED_AT + 5 * HOUR }),
      ),
      FETCHED_AT,
    );
    expect(snapshot).toEqual({ kind: 'running', breachAtMs: FETCHED_AT + 3 * HOUR });
  });

  it('ignores a paused cycle when another cycle is running (mixed metrics)', () => {
    const snapshot = parseSla(
      body(
        metric('paused', { paused: true, breachAtMs: FETCHED_AT + HOUR }),
        metric('running', { breachAtMs: FETCHED_AT + 6 * HOUR }),
      ),
      FETCHED_AT,
    );
    expect(snapshot).toEqual({ kind: 'running', breachAtMs: FETCHED_AT + 6 * HOUR });
  });

  it('returns paused when every ongoing cycle is paused', () => {
    const snapshot = parseSla(
      body(metric('a', { paused: true, breachAtMs: FETCHED_AT + HOUR }), metric('b', { paused: true }), metric('c')),
      FETCHED_AT,
    );
    expect(snapshot).toEqual({ kind: 'paused' });
  });

  it('uses fetch time plus remaining time when breachTime is absent', () => {
    const snapshot = parseSla(body(metric('a', { remainingMs: 90 * 60 * 1000 })), FETCHED_AT);
    expect(snapshot).toEqual({ kind: 'running', breachAtMs: FETCHED_AT + 90 * 60 * 1000 });
  });

  it('skips completed cycles and metrics without an ongoing cycle', () => {
    const completedOnly = { id: 'x', name: 'x', completedCycles: [{ breached: true }] };
    expect(parseSla(body(completedOnly), FETCHED_AT)).toEqual({ kind: 'none' });
  });
});

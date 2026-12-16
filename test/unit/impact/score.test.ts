import { describe, expect, it } from 'vitest';
import { computeImpact, LEVEL_MIN_SCORE, NEAR_BREACH_THRESHOLD_MS, SCORE_WEIGHTS } from '../../../src/domain/impact';
import type { ImpactRequest, Organization, SlaSnapshot, StatusCategory } from '../../../src/domain/impact';

const NOW = Date.UTC(2026, 11, 15, 10, 0, 0);
const H = 60 * 60 * 1000;
const none: SlaSnapshot = { kind: 'none' };

function req(
  key: string,
  opts: { sla?: SlaSnapshot; orgs?: Organization[]; status?: StatusCategory } = {},
): ImpactRequest {
  return { key, statusCategory: opts.status ?? 'new', sla: opts.sla ?? none, organizations: opts.orgs ?? [] };
}
const run = (requests: ImpactRequest[], bugPriorityName: string | null = 'Low', bugPriorityId: string | null = null) =>
  computeImpact({ evaluatedAtMs: NOW, bugPriorityName, bugPriorityId, requests });
const running = (ms: number): SlaSnapshot => ({ kind: 'running', breachAtMs: NOW + ms });
const org = (id: string, name = `Org ${id}`): Organization => ({ id, name });

describe('rule 1: resolved requests are excluded and duplicates count once', () => {
  it('excludes done requests and counts them as resolved (AC-5)', () => {
    const r = run([req('SUP-1'), req('SUP-2', { status: 'done', sla: { kind: 'breached' }, orgs: [org('a')] })]);
    expect(r.openCount).toBe(1);
    expect(r.resolvedCount).toBe(1);
    expect(r.breachedCount).toBe(0);
    expect(r.distinctOrganizationCount).toBe(0);
    expect(r.score).toBe(1);
  });
  it('counts a duplicate key once', () => {
    const r = run([req('SUP-1'), req('SUP-1')]);
    expect(r.openCount).toBe(1);
  });
});

describe('rule 2: each open request scores 1 point', () => {
  it('scores 3 open requests with no SLA and no organization as 3 (AC-1)', () => {
    const r = run([req('SUP-1'), req('SUP-2'), req('SUP-3')]);
    expect(r.openCount).toBe(3);
    expect(r.score).toBe(3);
  });
});

describe('rule 3: SLA points', () => {
  it('adds 3 for breached', () => {
    const r = run([req('SUP-1', { sla: { kind: 'breached' } })]);
    expect(r.score).toBe(4);
    expect(r.rows[0].slaLabel).toBe('breached');
  });
  it('treats breachAtMs == evaluatedAtMs as breached', () => {
    const r = run([req('SUP-1', { sla: running(0) })]);
    expect(r.rows[0].slaLabel).toBe('breached');
    expect(r.score).toBe(4);
  });
  it('treats a past breach time as breached', () => {
    const r = run([req('SUP-1', { sla: running(-5 * H) })]);
    expect(r.breachedCount).toBe(1);
  });
  it('adds 2 for near breach, including exactly 4 h left', () => {
    expect(NEAR_BREACH_THRESHOLD_MS).toBe(4 * H);
    const r = run([req('SUP-1', { sla: running(4 * H) }), req('SUP-2', { sla: running(1) })]);
    expect(r.nearBreachCount).toBe(2);
    expect(r.score).toBe(2 + 2 * 2);
  });
  it('gives 0 points for 4 h + 1 ms left (on track)', () => {
    const r = run([req('SUP-1', { sla: running(4 * H + 1) })]);
    expect(r.rows[0].slaLabel).toBe('on track');
    expect(r.nearBreachCount).toBe(0);
    expect(r.score).toBe(1);
  });
  it('gives 0 points for paused and does not count it as near breach or breached (AC-4)', () => {
    const r = run([req('SUP-1', { sla: { kind: 'paused' } })]);
    expect(r.pausedCount).toBe(1);
    expect(r.nearBreachCount).toBe(0);
    expect(r.breachedCount).toBe(0);
    expect(r.openCount).toBe(1);
    expect(r.score).toBe(1);
  });
  it('gives 0 points for no SLA and labels it (AC-3)', () => {
    const r = run([req('SUP-1')]);
    expect(r.noSlaCount).toBe(1);
    expect(r.rows[0].slaLabel).toBe('no SLA');
    expect(r.score).toBe(1);
  });
  it('counts 1 breached, 1 near breach and 1 ample (AC-2)', () => {
    const r = run([
      req('SUP-1', { sla: { kind: 'breached' } }),
      req('SUP-2', { sla: running(2 * H) }),
      req('SUP-3', { sla: running(20 * H) }),
    ]);
    expect(r.breachedCount).toBe(1);
    expect(r.nearBreachCount).toBe(1);
  });
});

describe('unavailable SLA: the viewer cannot see it (AC-11, AC-74)', () => {
  const unavailable: SlaSnapshot = { kind: 'unavailable' };

  it('counts the request as open with the row label and no SLA points', () => {
    const r = run([req('SUP-1', { sla: unavailable })]);
    expect(r.openCount).toBe(1);
    expect(r.unavailableSlaCount).toBe(1);
    expect(r.rows[0].slaLabel).toBe('SLA not visible to you');
    expect(r.rows[0].remainingMs).toBeNull();
    expect(r.score).toBe(1);
  });
  it('counts its organizations and leaves the other SLA counts alone', () => {
    const r = run([req('SUP-1', { sla: unavailable, orgs: [org('a')] })]);
    expect(r.distinctOrganizationCount).toBe(1);
    expect(r.score).toBe(SCORE_WEIGHTS.openRequest + SCORE_WEIGHTS.organization);
    expect([r.breachedCount, r.nearBreachCount, r.pausedCount, r.noSlaCount]).toEqual([0, 0, 0, 0]);
    expect(r.nearestBreach).toBeNull();
  });
  it('scores only the visible SLAs in a mix and counts the unavailable ones', () => {
    const r = run([
      req('SUP-1', { sla: { kind: 'breached' } }),
      req('SUP-2', { sla: running(H) }),
      req('SUP-3', { sla: unavailable }),
      req('SUP-4', { sla: unavailable }),
    ]);
    expect(r.breachedCount).toBe(1);
    expect(r.nearBreachCount).toBe(1);
    expect(r.unavailableSlaCount).toBe(2);
    expect(r.score).toBe(4 * SCORE_WEIGHTS.openRequest + SCORE_WEIGHTS.breached + SCORE_WEIGHTS.nearBreach);
  });
  it('does not count a resolved request as unavailable', () => {
    const r = run([req('SUP-1', { sla: unavailable, status: 'done' }), req('SUP-2')]);
    expect(r.unavailableSlaCount).toBe(0);
    expect(r.resolvedCount).toBe(1);
  });
  it('keeps score equal to the sum of the shown terms over a table of mixed inputs (AC-62)', () => {
    const slas: SlaSnapshot[] = [none, { kind: 'paused' }, { kind: 'breached' }, running(2 * H), running(30 * H), unavailable];
    for (let n = 0; n < 200; n++) {
      const requests = Array.from({ length: n % 9 }, (_, i) =>
        req(`SUP-${i + 1}`, {
          sla: slas[(n * 7 + i * 3) % slas.length],
          orgs: i % 3 === 0 ? [] : [org(String((n + i) % 4))],
          status: (n + i) % 5 === 0 ? 'done' : 'new',
        }),
      );
      const r = run(requests);
      expect(r.score, `input ${n}`).toBe(
        r.openCount * SCORE_WEIGHTS.openRequest +
          r.breachedCount * SCORE_WEIGHTS.breached +
          r.nearBreachCount * SCORE_WEIGHTS.nearBreach +
          r.distinctOrganizationCount * SCORE_WEIGHTS.organization,
      );
    }
  });
});

describe('rule 4: each distinct organization scores 2 points', () => {
  it('counts organizations by id and sorts them by name (AC-29)', () => {
    const r = run([
      req('SUP-1', { orgs: [org('a', 'Acme')] }),
      req('SUP-2', { orgs: [org('b', 'Beta')] }),
      req('SUP-3', { orgs: [org('a', 'Acme')] }),
    ]);
    expect(r.distinctOrganizationCount).toBe(2);
    expect(r.organizations).toEqual([
      { name: 'Acme', requestCount: 2 },
      { name: 'Beta', requestCount: 1 },
    ]);
    expect(r.score).toBe(3 + 4);
  });
  it('groups requests without an organization and gives no points (AC-30)', () => {
    const r = run([req('SUP-1'), req('SUP-2', { orgs: [org('a')] })]);
    expect(r.noOrganizationCount).toBe(1);
    expect(r.distinctOrganizationCount).toBe(1);
    expect(r.score).toBe(2 + 2);
  });
  it('lists organization names per row', () => {
    const r = run([req('SUP-1', { orgs: [org('b', 'Beta'), org('a', 'Acme')] })]);
    expect(r.rows[0].organizationNames).toEqual(['Acme', 'Beta']);
  });
});

describe('rule 5: score is the sum of rules 2 to 4', () => {
  it('sums request, SLA and organization points', () => {
    const r = run([req('SUP-1', { sla: { kind: 'breached' }, orgs: [org('a')] })]);
    expect(r.score).toBe(1 + 3 + 2);
  });
});

describe('rule 6: level thresholds', () => {
  const scoreOf = (n: number) => run(Array.from({ length: n }, (_, i) => req(`SUP-${i + 1}`)));
  it('is None with no open requests', () => {
    expect(run([]).level).toBe('None');
    expect(run([req('SUP-1', { status: 'done' })]).level).toBe('None');
  });
  it.each([
    [1, 'Low'], [3, 'Low'], [4, 'Medium'], [7, 'Medium'], [8, 'High'], [11, 'High'], [12, 'Critical'], [20, 'Critical'],
  ])('score %i is %s', (n, level) => {
    const r = scoreOf(n);
    expect(r.score).toBe(n);
    expect(r.level).toBe(level);
  });
});

describe('rule 7: nearest breach', () => {
  it('picks the smallest positive remaining time', () => {
    const r = run([req('SUP-1', { sla: running(5 * H) }), req('SUP-2', { sla: running(1 * H) })]);
    expect(r.nearestBreach).toEqual({ requestKey: 'SUP-2', remainingMs: H });
  });
  it('breaks ties by key', () => {
    const r = run([req('SUP-9', { sla: running(H) }), req('SUP-2', { sla: running(H) })]);
    expect(r.nearestBreach?.requestKey).toBe('SUP-2');
  });
  it('ignores breached, paused and no-SLA requests (AC-31)', () => {
    const r = run([req('SUP-1', { sla: { kind: 'breached' } }), req('SUP-2', { sla: { kind: 'paused' } }), req('SUP-3')]);
    expect(r.nearestBreach).toBeNull();
  });
  it('ignores a running SLA whose breach time has passed', () => {
    expect(run([req('SUP-1', { sla: running(-H) })]).nearestBreach).toBeNull();
  });
});

describe('determinism and ordering (AC-8)', () => {
  it('returns deep-equal output for identical input', () => {
    const requests = [req('SUP-2', { sla: running(H), orgs: [org('a')] }), req('SUP-1')];
    expect(run(requests)).toEqual(run(requests));
  });
  it('does not mutate its input', () => {
    const requests = [req('SUP-2'), req('SUP-1')];
    const copy = structuredClone(requests);
    run(requests);
    expect(requests).toEqual(copy);
  });
  it('sorts rows by project key then issue number', () => {
    const r = run([req('SUP-10'), req('SUP-2'), req('ABC-30')]);
    expect(r.rows.map((x) => x.key)).toEqual(['ABC-30', 'SUP-2', 'SUP-10']);
  });
});

describe('worked example', () => {
  const acme = org('acme', 'Acme Analytics [demo]');
  const globex = org('globex', 'Globex Retail [demo]');
  const initech = org('initech', 'Initech Health [demo]');
  const requests = (slas: SlaSnapshot[]): ImpactRequest[] => [
    req('R1', { sla: slas[0], orgs: [acme] }),
    req('R2', { sla: slas[1], orgs: [globex] }),
    req('R3', { sla: slas[2], orgs: [acme] }),
    req('R4', { sla: slas[3], orgs: [initech] }),
    req('R5', { sla: slas[4] }),
    req('R6', { sla: slas[5], orgs: [globex] }),
  ];

  it('gives score 17, Critical, mismatch, nearest breach R1 in 1 h 30 m', () => {
    const r = run(requests([running(1.5 * H), { kind: 'breached' }, running(23 * H), { kind: 'paused' }, none, running(8 * H)]));
    expect(r.score).toBe(17);
    expect(r.level).toBe('Critical');
    expect(r.mismatch).toBe(true);
    expect(r.openCount).toBe(6);
    expect(r.breachedCount).toBe(1);
    expect(r.nearBreachCount).toBe(1);
    expect(r.pausedCount).toBe(1);
    expect(r.noSlaCount).toBe(1);
    expect(r.distinctOrganizationCount).toBe(3);
    expect(r.noOrganizationCount).toBe(1);
    expect(r.nearestBreach).toEqual({ requestKey: 'R1', remainingMs: 1.5 * H });
  });

  it('gives score 12, still Critical, with no SLA data', () => {
    const r = run(requests([none, none, none, none, none, none]));
    expect(r.score).toBe(12);
    expect(r.level).toBe('Critical');
    expect(r.mismatch).toBe(true);
  });
});

describe('exported score weights and level thresholds', () => {
  it('exports the weights and thresholds with their exact values (RC-04)', () => {
    expect(SCORE_WEIGHTS).toEqual({ openRequest: 1, breached: 3, nearBreach: 2, organization: 2 });
    expect(LEVEL_MIN_SCORE).toEqual({ Low: 1, Medium: 4, High: 8, Critical: 12 });
  });

  it('keeps the exported values frozen so they cannot be changed at run time', () => {
    expect(Object.isFrozen(SCORE_WEIGHTS)).toBe(true);
    expect(Object.isFrozen(LEVEL_MIN_SCORE)).toBe(true);
  });

  it('derives the score from the exported weights (RC-04)', () => {
    const r = run([
      req('SUP-1', { sla: { kind: 'breached' }, orgs: [org('a')] }),
      req('SUP-2', { sla: running(H), orgs: [org('b')] }),
    ]);
    expect(r.score).toBe(
      2 * SCORE_WEIGHTS.openRequest + SCORE_WEIGHTS.breached + SCORE_WEIGHTS.nearBreach + 2 * SCORE_WEIGHTS.organization,
    );
  });

  it('puts each level boundary exactly at its exported minimum score (RC-04)', () => {
    const levels = ['Low', 'Medium', 'High', 'Critical'] as const;
    for (const level of levels) {
      const min = LEVEL_MIN_SCORE[level];
      expect(run(Array.from({ length: min }, (_, i) => req(`SUP-${i + 1}`))).level).toBe(level);
      const below = run(Array.from({ length: min - 1 }, (_, i) => req(`SUP-${i + 1}`))).level;
      expect(below).not.toBe(level);
    }
  });

  it('returns None for an empty request list whatever the thresholds are', () => {
    expect(run([]).level).toBe('None');
  });
});

import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  computeImpact,
  LEVEL_MIN_SCORE,
  SCORE_WEIGHTS,
  type ImpactRequest,
  type ImpactResult,
  type SlaSnapshot,
} from '../../../src/domain/impact';
import { ImpactSummary } from '../../../src/frontend/components/ImpactSummary';
import { RequestTable } from '../../../src/frontend/components/RequestTable';
import { explainImpact, toPanelViewModel } from '../../../src/frontend/view-model';
import type { PanelResult } from '../../../src/services/impact-service';
import { byTag, mount, textOf, textsOf } from './forge-ui-stub';

vi.mock('@forge/react', async () => {
  const stub = (await import('./forge-ui-stub')).forgeReactStub;
  const React = await import('react');
  return {
    ...stub,
    DynamicTable: ({
      rows,
    }: {
      rows: { key: string; cells: { key: string; content: React.ReactNode }[] }[];
    }) =>
      React.createElement(
        'table',
        null,
        rows.map((r) =>
          React.createElement(
            'row',
            { key: r.key },
            r.cells.map((c) => React.createElement('cell', { key: c.key, name: c.key }, c.content)),
          ),
        ),
      ),
    Lozenge: ({ children, ...props }: { children?: React.ReactNode } & Record<string, unknown>) =>
      React.createElement('lozenge', props, children),
  };
});

const NOW = Date.UTC(2026, 11, 15, 10, 0, 0);
const H = 3_600_000;

const req = (key: string, extra: Partial<ImpactRequest> = {}): ImpactRequest => ({
  key,
  statusCategory: 'new',
  sla: { kind: 'none' },
  organizations: [],
  ...extra,
});

const org = (n: number) => ({ id: `org-${n}`, name: `Org ${n}` });

const impactOf = (
  requests: ImpactRequest[],
  priority: string | null = 'Low',
  priorityId: string | null = null,
): ImpactResult => computeImpact({ evaluatedAtMs: NOW, bugPriorityName: priority, bugPriorityId: priorityId, requests });

const okResult = (
  requests: ImpactRequest[],
  priority: string | null = 'Low',
  priorityId: string | null = null,
  truncated = false,
): PanelResult => ({
  state: 'ok',
  bugKey: 'ENG-1',
  priorityName: priority,
  impact: impactOf(requests, priority, priorityId),
  evaluatedAt: new Date(NOW).toISOString(),
  truncated,
});

/** Five open requests across four organizations, no SLA points: the demo bug once its matches are linked. */
const demoRequests = (): ImpactRequest[] => [
  req('SUP-1', { organizations: [org(1)] }),
  req('SUP-2', { organizations: [org(2)] }),
  req('SUP-3', { organizations: [org(3)] }),
  req('SUP-4'),
  req('SUP-5', { organizations: [org(4)] }),
];

// ---------------------------------------------------------------------------------------------
// Parsing the explanation back into numbers, so the tests check the arithmetic and not a copy of
// the implementation's strings.
// ---------------------------------------------------------------------------------------------

const TERM = /^(\d+) (open requests?|breached SLAs?|near-breach SLAs?|organizations?)\u00a0×\u00a0(\d+)$/;

interface Parsed {
  level: string;
  terms: { count: number; noun: string; weight: number }[];
  total: number;
  range: string;
}

function parse(why: string): Parsed {
  const m = /^Why (\w+): (.+) = (\d+) \((.+)\)\.$/.exec(why);
  if (!m) throw new Error(`Unparseable explanation: ${why}`);
  const terms = m[2].split(' + ').map((t) => {
    const tm = TERM.exec(t);
    if (!tm) throw new Error(`Unparseable term: ${t}`);
    return { count: Number(tm[1]), noun: tm[2], weight: Number(tm[3]) };
  });
  return { level: m[1], terms, total: Number(m[3]), range: m[4] };
}

// A small seeded generator (mulberry32) so the table is the same on every run and every machine.
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generateInput(rand: () => number): { requests: ImpactRequest[]; priority: string | null } {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
  const count = Math.floor(rand() * 16);
  const requests: ImpactRequest[] = [];
  for (let i = 0; i < count; i++) {
    const sla: SlaSnapshot = pick<SlaSnapshot>([
      { kind: 'none' },
      { kind: 'paused' },
      { kind: 'breached' },
      { kind: 'running', breachAtMs: NOW - H },
      { kind: 'running', breachAtMs: NOW + 2 * H },
      { kind: 'running', breachAtMs: NOW + 30 * H },
      { kind: 'unavailable' },
    ]);
    const orgCount = Math.floor(rand() * 4);
    const organizations = Array.from({ length: orgCount }, () => org(Math.floor(rand() * 7)));
    requests.push({
      key: `SUP-${Math.floor(rand() * 20) + 1}`, // collisions exercise duplicate keys
      statusCategory: pick(['new', 'indeterminate', 'done'] as const),
      sla,
      organizations,
    });
  }
  const priority = pick<string | null>(['Low', 'Medium', 'High', 'Highest', 'Urgent', null]);
  return { requests, priority };
}

describe('explainImpact: the terms add up to the score (AC-62, RC-04)', () => {
  it('holds over a seeded table of 300 generated inputs', () => {
    const rand = seeded(20261216);
    const levelsSeen = new Set<string>();
    let withExplanation = 0;
    let withHiddenSla = 0;
    for (let n = 0; n < 300; n++) {
      const { requests, priority } = generateInput(rand);
      const impact = impactOf(requests, priority);
      if (impact.unavailableSlaCount > 0) withHiddenSla++;
      const { why } = explainImpact(impact, priority);
      if (impact.level === 'None') {
        expect(why).toBeNull();
        continue;
      }
      withExplanation++;
      levelsSeen.add(impact.level);
      const p = parse(why as string);
      const sum = p.terms.reduce((s, t) => s + t.count * t.weight, 0);
      expect(sum, `input ${n}: ${why}`).toBe(impact.score);
      expect(p.total, `input ${n}: ${why}`).toBe(impact.score);
      expect(p.level, `input ${n}: ${why}`).toBe(impact.level);
      // every shown term is non-zero
      for (const t of p.terms) expect(t.count).toBeGreaterThan(0);
      // the counts shown are the counts in the result
      const byNoun = (re: RegExp) => p.terms.find((t) => re.test(t.noun))?.count ?? 0;
      expect(byNoun(/^open/)).toBe(impact.openCount);
      expect(byNoun(/^breached/)).toBe(impact.breachedCount);
      expect(byNoun(/^near-breach/)).toBe(impact.nearBreachCount);
      expect(byNoun(/^organization/)).toBe(impact.distinctOrganizationCount);
      // a hidden SLA earns no points, so it never appears as a term
      expect(why).not.toMatch(/not visible|unavailable/);
    }
    expect(withExplanation).toBeGreaterThan(150);
    expect(withHiddenSla).toBeGreaterThan(50);
    // the table reaches every level that has an explanation, so each range wording is exercised
    expect([...levelsSeen].sort()).toEqual(['Critical', 'High', 'Low', 'Medium']);
  });

  it('uses the exported weights, never copied numbers (RC-04)', () => {
    const impact = impactOf([
      req('SUP-1', { sla: { kind: 'breached' }, organizations: [org(1)] }),
      req('SUP-2', { sla: { kind: 'running', breachAtMs: NOW + H } }),
    ]);
    const p = parse(explainImpact(impact, 'Low').why as string);
    const weights = Object.fromEntries(p.terms.map((t) => [t.noun.replace(/s$/, ''), t.weight]));
    expect(weights['open request']).toBe(SCORE_WEIGHTS.openRequest);
    expect(weights['breached SLA']).toBe(SCORE_WEIGHTS.breached);
    expect(weights['near-breach SLA']).toBe(SCORE_WEIGHTS.nearBreach);
    expect(weights['organization']).toBe(SCORE_WEIGHTS.organization);
  });
});

describe('explainImpact: text (AC-62)', () => {
  it('matches the specified example for the demo bug after linking', () => {
    const impact = impactOf(demoRequests());
    expect(impact.score).toBe(13);
    expect(explainImpact(impact, 'Low').why).toBe(
      'Why Critical: 5 open requests\u00a0×\u00a01 + 4 organizations\u00a0×\u00a02 = 13 (Critical is 12 or more).',
    );
  });

  it('lists terms in the order open, breached, near-breach, organizations', () => {
    const impact = impactOf([
      req('SUP-1', { sla: { kind: 'breached' }, organizations: [org(1)] }),
      req('SUP-2', { sla: { kind: 'running', breachAtMs: NOW + H } }),
    ]);
    // 2 open + 1 breached x 3 + 1 near-breach x 2 + 1 organization x 2 = 9
    expect(explainImpact(impact, 'Low').why).toBe(
      'Why High: 2 open requests\u00a0×\u00a01 + 1 breached SLA\u00a0×\u00a03 + 1 near-breach SLA\u00a0×\u00a02 + 1 organization\u00a0×\u00a02 = 9 (High is 8 to 11).',
    );
  });

  it('shows only non-zero terms', () => {
    const impact = impactOf([req('SUP-1'), req('SUP-2'), req('SUP-3'), req('SUP-4')]);
    const why = explainImpact(impact, 'Low').why as string;
    expect(why).toBe('Why Medium: 4 open requests\u00a0×\u00a01 = 4 (Medium is 4 to 7).');
    expect(why).not.toMatch(/breached|near-breach|organization/);
  });

  it('names the range from the exported thresholds: next minimum minus one', () => {
    const cases: [ImpactRequest[], string, string][] = [
      [[req('SUP-1')], 'Low', `(Low is ${LEVEL_MIN_SCORE.Low} to ${LEVEL_MIN_SCORE.Medium - 1})`],
      [
        Array.from({ length: 4 }, (_, i) => req(`SUP-${i + 1}`)),
        'Medium',
        `(Medium is ${LEVEL_MIN_SCORE.Medium} to ${LEVEL_MIN_SCORE.High - 1})`,
      ],
      [
        Array.from({ length: 8 }, (_, i) => req(`SUP-${i + 1}`)),
        'High',
        `(High is ${LEVEL_MIN_SCORE.High} to ${LEVEL_MIN_SCORE.Critical - 1})`,
      ],
      [
        Array.from({ length: 12 }, (_, i) => req(`SUP-${i + 1}`)),
        'Critical',
        `(Critical is ${LEVEL_MIN_SCORE.Critical} or more)`,
      ],
    ];
    for (const [requests, level, range] of cases) {
      const impact = impactOf(requests);
      expect(impact.level).toBe(level);
      expect(explainImpact(impact, 'Low').why).toMatch(new RegExp(`^Why ${level}: .* ${range.replace(/[()]/g, '\\$&')}\\.$`));
    }
  });

  it('is exact at each boundary score (3 is Low, 4 Medium, 7 Medium, 8 High, 11 High, 12 Critical)', () => {
    const levelFor = (n: number) => impactOf(Array.from({ length: n }, (_, i) => req(`SUP-${i + 1}`)));
    for (const [n, level] of [
      [3, 'Low'],
      [4, 'Medium'],
      [7, 'Medium'],
      [8, 'High'],
      [11, 'High'],
      [12, 'Critical'],
      [40, 'Critical'],
    ] as const) {
      const impact = levelFor(n);
      expect(impact.level).toBe(level);
      expect(parse(explainImpact(impact, 'Low').why as string)).toMatchObject({ level, total: n });
    }
  });

  it('counts a request once when its key is duplicated, and ignores done requests', () => {
    const impact = impactOf([
      req('SUP-1', { organizations: [org(1)] }),
      req('SUP-1', { organizations: [org(1)] }),
      req('SUP-2', { statusCategory: 'done', organizations: [org(2)] }),
    ]);
    expect(explainImpact(impact, 'Low').why).toBe(
      'Why Low: 1 open request\u00a0×\u00a01 + 1 organization\u00a0×\u00a02 = 3 (Low is 1 to 3).',
    );
  });

  it('does not change the score or level (RC-04)', () => {
    const impact = impactOf(demoRequests());
    const before = JSON.stringify(impact);
    explainImpact(impact, 'Low');
    expect(JSON.stringify(impact)).toBe(before);
    expect(impact).toMatchObject({ score: 13, level: 'Critical' });
  });
});

describe('explainImpact: level None (AC-63)', () => {
  it('has no explanation and no mismatch line with nothing linked', () => {
    const impact = impactOf([]);
    expect(explainImpact(impact, 'Low')).toEqual({ why: null, mismatchLine: null });
  });

  it('has no explanation when every linked request is resolved', () => {
    const impact = impactOf([req('SUP-1', { statusCategory: 'done' })]);
    expect(impact.level).toBe('None');
    expect(explainImpact(impact, 'Low')).toEqual({ why: null, mismatchLine: null });
  });
});

describe('explainImpact: singular and plural (AC-64)', () => {
  it('uses the singular for a count of 1 in every term', () => {
    const impact = impactOf([
      req('SUP-1', { sla: { kind: 'breached' }, organizations: [org(1)] }),
      req('SUP-2', { sla: { kind: 'running', breachAtMs: NOW + H } }),
    ]);
    const why = explainImpact(impact, 'Low').why as string;
    expect(why).toContain('1 breached SLA\u00a0×\u00a03');
    expect(why).toContain('1 near-breach SLA\u00a0×\u00a02');
    expect(why).toContain('1 organization\u00a0×\u00a02');
    expect(why).not.toMatch(/1 [a-z-]+ (requests|SLAs|organizations)\b/);
  });

  it('uses "1 open request" for a single open request', () => {
    const why = explainImpact(impactOf([req('SUP-1')]), 'Low').why as string;
    expect(why).toBe('Why Low: 1 open request\u00a0×\u00a01 = 1 (Low is 1 to 3).');
  });

  it('uses the plural for counts of 2 or more', () => {
    const impact = impactOf([
      req('SUP-1', { sla: { kind: 'breached' }, organizations: [org(1)] }),
      req('SUP-2', { sla: { kind: 'breached' }, organizations: [org(2)] }),
      req('SUP-3', { sla: { kind: 'running', breachAtMs: NOW + H } }),
      req('SUP-4', { sla: { kind: 'running', breachAtMs: NOW + 2 * H } }),
    ]);
    const why = explainImpact(impact, 'Low').why as string;
    expect(why).toContain('4 open requests\u00a0×\u00a01');
    expect(why).toContain('2 breached SLAs\u00a0×\u00a03');
    expect(why).toContain('2 near-breach SLAs\u00a0×\u00a02');
    expect(why).toContain('2 organizations\u00a0×\u00a02');
  });
});

describe('explainImpact: mismatch sentence (AC-65)', () => {
  it('spells out the mismatch when the flag is set', () => {
    const impact = impactOf(demoRequests(), 'Low');
    expect(impact.mismatch).toBe(true);
    expect(explainImpact(impact, 'Low').mismatchLine).toBe(
      'Jira priority Low suggests Low impact; customer impact is Critical.',
    );
  });

  it('names the implied level, not the priority name, after "suggests"', () => {
    const impact = impactOf(demoRequests(), 'Minor');
    expect(explainImpact(impact, 'Minor').mismatchLine).toBe(
      'Jira priority Minor suggests Low impact; customer impact is Critical.',
    );
    const medium = impactOf(demoRequests(), 'Medium');
    expect(explainImpact(medium, 'Medium').mismatchLine).toBe(
      'Jira priority Medium suggests Medium impact; customer impact is Critical.',
    );
  });

  it('has no mismatch line when the flag is not set', () => {
    const impact = impactOf(demoRequests(), 'Highest');
    expect(impact.mismatch).toBe(false);
    const e = explainImpact(impact, 'Highest');
    expect(e.mismatchLine).toBeNull();
    expect(e.why).not.toBeNull();
  });

  it('keeps the explanation and shows no mismatch line for an unrecognised priority', () => {
    const impact = impactOf(demoRequests(), 'Urgent');
    expect(impact.priorityRecognised).toBe(false);
    const e = explainImpact(impact, 'Urgent');
    expect(e.why).toContain('Why Critical:');
    expect(e.mismatchLine).toBeNull();
  });

  it('states the mismatch with the level the system id implies for a translated priority (AC-71)', () => {
    const impact = impactOf(demoRequests(), 'Niedrig', '4');
    expect(impact.impliedLevel).toBe('Low');
    expect(impact.mismatch).toBe(true);
    const e = explainImpact(impact, 'Niedrig');
    expect(e.why).toContain('Why Critical:');
    expect(e.mismatchLine).toBe('Jira priority Niedrig suggests Low impact; customer impact is Critical.');
  });

  it('shows no mismatch line for a custom priority id (AC-72)', () => {
    const impact = impactOf(demoRequests(), 'P3', '10001');
    const e = explainImpact(impact, 'P3');
    expect(e.why).toContain('Why Critical:');
    expect(e.mismatchLine).toBeNull();
  });

  it('keeps the explanation and shows no mismatch line when the bug has no priority', () => {
    const impact = impactOf(demoRequests(), null);
    const e = explainImpact(impact, null);
    expect(e.why).toContain('Why Critical:');
    expect(e.mismatchLine).toBeNull();
  });
});

describe('panel view model carries the explanation (AC-62, AC-63, AC-65)', () => {
  const okView = (r: PanelResult) => {
    const v = toPanelViewModel(r);
    if (v.kind !== 'ok') throw new Error('expected ok view');
    return v;
  };

  it('puts why and the mismatch line on the ok view', () => {
    const v = okView(okResult(demoRequests(), 'Low'));
    expect(v.whyText).toBe(
      'Why Critical: 5 open requests\u00a0×\u00a01 + 4 organizations\u00a0×\u00a02 = 13 (Critical is 12 or more).',
    );
    expect(v.mismatchLine).toBe('Jira priority Low suggests Low impact; customer impact is Critical.');
    expect(v.showMismatch).toBe(true);
  });

  it('has neither for the empty state', () => {
    const v = okView(okResult([], 'Low'));
    expect(v.whyText).toBeNull();
    expect(v.mismatchLine).toBeNull();
  });

  it('keeps the existing not-recognised note next to the explanation', () => {
    const v = okView(okResult(demoRequests(), 'Urgent'));
    expect(v.whyText).toContain('Why Critical:');
    expect(v.mismatchLine).toBeNull();
    expect(v.priorityNote).toBe("Priority 'Urgent' is not recognised, so no mismatch check was made.");
  });
});

describe('ImpactSummary renders the explanation under the level lozenge (AC-62, AC-63, AC-65)', () => {
  const view = (r: PanelResult) => {
    const v = toPanelViewModel(r);
    if (v.kind !== 'ok') throw new Error('expected ok view');
    return v;
  };

  it('renders the why line and then the mismatch line directly under the lozenge', async () => {
    const r = await mount(React.createElement(ImpactSummary, { vm: view(okResult(demoRequests(), 'Low')) }));
    const texts = textsOf(r);
    const why = 'Why Critical: 5 open requests\u00a0×\u00a01 + 4 organizations\u00a0×\u00a02 = 13 (Critical is 12 or more).';
    const mismatch = 'Jira priority Low suggests Low impact; customer impact is Critical.';
    expect(texts[0]).toBe(why);
    // the lozenge comes first, then the why line, then the mismatch line, then the counts
    const full = textOf(r.root);
    expect(full.indexOf('Critical')).toBeLessThan(full.indexOf(why));
    expect(full.indexOf(why)).toBeGreaterThan(-1);
    expect(full.indexOf(mismatch)).toBeGreaterThan(full.indexOf(why));
    expect(full.indexOf('Open linked requests')).toBeGreaterThan(full.indexOf(mismatch));
  });

  it('AC-65: adds a second line saying which way the mismatch points, after the AC-65 sentence', async () => {
    const r = await mount(React.createElement(ImpactSummary, { vm: view(okResult(demoRequests(), 'Low')) }));
    const texts = textsOf(r);
    const sentence = 'Jira priority Low suggests Low impact; customer impact is Critical.';
    const direction = 'Customer impact is higher than the Jira priority suggests.';
    expect(texts.indexOf(direction)).toBe(texts.indexOf(sentence) + 1);
    const notice = byTag(r, 'notice')[0];
    expect(notice.props.appearance).toBe('warning');
    expect(notice.props.title).toBe('Priority mismatch');
    expect(notice.findAll((n) => n.type === 'text').map(textOf)).toEqual([sentence, direction]);
  });

  it('AC-62: keeps a non-breaking space on both sides of each multiplication sign', async () => {
    const r = await mount(React.createElement(ImpactSummary, { vm: view(okResult(demoRequests(), 'Low')) }));
    const why = textsOf(r)[0];
    expect(why).toContain('requests\u00a0\u00d7\u00a01');
    expect(why).toContain('organizations\u00a0\u00d7\u00a02');
    expect(why).not.toMatch(/ \u00d7|\u00d7 /);
  });

  it('shows no direction line without a mismatch', async () => {
    const r = await mount(React.createElement(ImpactSummary, { vm: view(okResult(demoRequests(), 'Highest')) }));
    expect(textOf(r.root)).not.toContain('higher than the Jira priority');
  });

  it('renders the why line and no mismatch line when the priority is not recognised', async () => {
    const r = await mount(React.createElement(ImpactSummary, { vm: view(okResult(demoRequests(), 'Urgent')) }));
    const full = textOf(r.root);
    expect(full).toContain('Why Critical:');
    expect(full).toContain("Priority 'Urgent' is not recognised, so no mismatch check was made.");
    expect(full).not.toContain('suggests');
  });

  it('renders no explanation line for level None', async () => {
    const r = await mount(React.createElement(ImpactSummary, { vm: view(okResult([], 'Low')) }));
    expect(textOf(r.root)).not.toContain('Why ');
    expect(textOf(r.root)).not.toContain('suggests');
  });

  it('renders no mismatch line when the flag is clear', async () => {
    const r = await mount(React.createElement(ImpactSummary, { vm: view(okResult(demoRequests(), 'Highest')) }));
    const full = textOf(r.root);
    expect(full).toContain('Why Critical:');
    expect(full).not.toContain('suggests');
  });
});

describe('requests whose SLA the viewer cannot see (AC-11, AC-62, AC-74)', () => {
  const hidden = (key: string, extra: Partial<ImpactRequest> = {}) =>
    req(key, { sla: { kind: 'unavailable' }, ...extra });

  const view = (r: PanelResult) => {
    const v = toPanelViewModel(r);
    if (v.kind !== 'ok') throw new Error('expected ok view');
    return v;
  };

  it('keeps the terms adding up to the score when some SLAs are hidden', () => {
    const impact = impactOf([
      hidden('SUP-1', { organizations: [org(1)] }),
      hidden('SUP-2'),
      req('SUP-3', { sla: { kind: 'breached' }, organizations: [org(2)] }),
    ]);
    expect(impact.unavailableSlaCount).toBe(2);
    // 3 open + 1 breached x 3 + 2 organizations x 2 = 10; the hidden SLAs add nothing
    expect(explainImpact(impact, 'Low').why).toBe(
      'Why High: 3 open requests\u00a0×\u00a01 + 1 breached SLA\u00a0×\u00a03 + 2 organizations\u00a0×\u00a02 = 10 (High is 8 to 11).',
    );
  });

  it('shows no SLA-not-visible line when the count is 0', async () => {
    const r = await mount(React.createElement(ImpactSummary, { vm: view(okResult(demoRequests())) }));
    expect(textOf(r.root)).not.toContain('SLA not visible');
  });

  it('shows "1 request" directly under the breached and near-breach counts when the count is 1', async () => {
    const r = await mount(
      React.createElement(ImpactSummary, { vm: view(okResult([hidden('SUP-1'), req('SUP-2')])) }),
    );
    const texts = textsOf(r);
    const line = 'SLA not visible to you: 1 request (no SLA points counted).';
    expect(texts).toContain(line);
    const at = texts.indexOf(line);
    expect(texts[at - 2]).toBe('Breached: 0');
    expect(texts[at - 1]).toBe('Near breach: 0');
    expect(texts[at + 1]).toBe('Resolved linked requests: 0');
  });

  it('says "No running SLA visible to you" when SLAs are hidden and none is running (AC-31, AC-74)', async () => {
    const r = await mount(
      React.createElement(ImpactSummary, { vm: view(okResult([hidden('SUP-1'), req('SUP-2')])) }),
    );
    expect(textsOf(r)).toContain('No running SLA visible to you');
    expect(textsOf(r)).not.toContain('No running SLA');
  });

  it('keeps "No running SLA" when no SLA is hidden (AC-31)', async () => {
    const r = await mount(React.createElement(ImpactSummary, { vm: view(okResult([req('SUP-1')])) }));
    expect(textsOf(r)).toContain('No running SLA');
  });

  it('shows "3 requests" when the count is 3', async () => {
    const r = await mount(
      React.createElement(ImpactSummary, {
        vm: view(okResult([hidden('SUP-1'), hidden('SUP-2'), hidden('SUP-3'), req('SUP-4')])),
      }),
    );
    expect(textsOf(r)).toContain('SLA not visible to you: 3 requests (no SLA points counted).');
  });

  it('renders the table label in a neutral lozenge with no remaining time', async () => {
    const vm = view(okResult([hidden('SUP-1'), req('SUP-2', { sla: { kind: 'breached' } })]));
    const r = await mount(React.createElement(RequestTable, { rows: vm.rows }));
    const rows = byTag(r, 'row');
    const hiddenRow = rows.find((row) => textOf(row).startsWith('SUP-1'));
    expect(hiddenRow).toBeDefined();
    const lozenge = hiddenRow!.findAll((n) => n.type === 'lozenge')[0];
    expect(textOf(lozenge)).toBe('SLA not visible to you');
    expect(lozenge.props.appearance).toBe('default');
    const remaining = hiddenRow!.findAll((n) => n.type === 'cell' && n.props.name === 'remaining')[0];
    expect(textOf(remaining)).toBe('Not applicable');
    expect(textOf(remaining)).not.toMatch(/\d/);
    // the visible breached request keeps its own appearance
    const breachedRow = rows.find((row) => textOf(row).startsWith('SUP-2'))!;
    expect(breachedRow.findAll((n) => n.type === 'lozenge')[0].props.appearance).toBe('removed');
  });
});

describe('ImpactSummary shows the truncation note only when items were left out (AC-88)', () => {
  const note =
    'Some linked items are not included: the figures cover at most 50 customer requests among the first 200 linked work items.';
  const view = (truncated: boolean) => {
    const v = toPanelViewModel(okResult(demoRequests(), 'Low', null, truncated));
    if (v.kind !== 'ok') throw new Error('expected ok view');
    return v;
  };

  it('shows the note when truncated is true', async () => {
    const r = await mount(React.createElement(ImpactSummary, { vm: view(true) }));
    expect(textsOf(r)).toContain(note);
  });

  it('places the note directly under the Why line, before the mismatch notice', async () => {
    const r = await mount(React.createElement(ImpactSummary, { vm: view(true) }));
    const texts = textsOf(r);
    expect(texts[0]).toMatch(/^Why Critical:/);
    expect(texts[1]).toBe(note);
    expect(textOf(r.root).indexOf(note)).toBeLessThan(textOf(r.root).indexOf('Jira priority Low suggests'));
  });

  it('hides the note when truncated is false', async () => {
    const r = await mount(React.createElement(ImpactSummary, { vm: view(false) }));
    expect(textOf(r.root)).not.toContain('Some linked items are not included');
  });
});

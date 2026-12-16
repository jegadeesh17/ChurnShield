import { levelForPriority, rank } from './priority';
import type {
  ImpactInput,
  ImpactLevel,
  ImpactRequest,
  ImpactResult,
  ImpactRow,
  SlaLabel,
} from './types';

export const NEAR_BREACH_THRESHOLD_MS = 4 * 60 * 60 * 1000;

export const SCORE_WEIGHTS = Object.freeze({
  openRequest: 1,
  breached: 3,
  nearBreach: 2,
  organization: 2,
} as const);

export const LEVEL_MIN_SCORE = Object.freeze({
  Low: 1,
  Medium: 4,
  High: 8,
  Critical: 12,
} as const);

function levelForScore(score: number, openCount: number): ImpactLevel {
  if (openCount === 0) return 'None';
  if (score >= LEVEL_MIN_SCORE.Critical) return 'Critical';
  if (score >= LEVEL_MIN_SCORE.High) return 'High';
  if (score >= LEVEL_MIN_SCORE.Medium) return 'Medium';
  return 'Low';
}

function classify(
  req: ImpactRequest,
  evaluatedAtMs: number,
): { label: SlaLabel; points: number; remainingMs: number | null } {
  const sla = req.sla;
  switch (sla.kind) {
    case 'breached':
      return { label: 'breached', points: SCORE_WEIGHTS.breached, remainingMs: null };
    case 'paused':
      return { label: 'paused', points: 0, remainingMs: null };
    case 'none':
      return { label: 'no SLA', points: 0, remainingMs: null };
    case 'unavailable':
      return { label: 'SLA not visible to you', points: 0, remainingMs: null };
    case 'running': {
      const remaining = sla.breachAtMs - evaluatedAtMs;
      if (remaining <= 0) return { label: 'breached', points: SCORE_WEIGHTS.breached, remainingMs: null };
      if (remaining <= NEAR_BREACH_THRESHOLD_MS) return { label: 'near breach', points: SCORE_WEIGHTS.nearBreach, remainingMs: remaining };
      return { label: 'on track', points: 0, remainingMs: remaining };
    }
  }
}

function keyOrder(a: string, b: string): number {
  const pa = /^(.*)-(\d+)$/.exec(a);
  const pb = /^(.*)-(\d+)$/.exec(b);
  if (pa && pb) {
    if (pa[1] !== pb[1]) return pa[1] < pb[1] ? -1 : 1;
    return Number(pa[2]) - Number(pb[2]);
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

function textOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function computeImpact(input: ImpactInput): ImpactResult {
  // Rule 1: duplicate keys count once; done requests are excluded.
  const seen = new Set<string>();
  const unique: ImpactRequest[] = [];
  for (const r of input.requests) {
    if (seen.has(r.key)) continue;
    seen.add(r.key);
    unique.push(r);
  }
  const open = unique.filter((r) => r.statusCategory !== 'done').sort((a, b) => keyOrder(a.key, b.key));
  const resolvedCount = unique.length - open.length;

  let breachedCount = 0;
  let nearBreachCount = 0;
  let pausedCount = 0;
  let noSlaCount = 0;
  let unavailableSlaCount = 0;
  let slaPoints = 0;
  let noOrganizationCount = 0;
  let nearest: { requestKey: string; remainingMs: number } | null = null;
  const rows: ImpactRow[] = [];
  const orgs = new Map<string, { name: string; requestCount: number }>();

  for (const r of open) {
    const c = classify(r, input.evaluatedAtMs);
    slaPoints += c.points;
    if (c.label === 'breached') breachedCount++;
    else if (c.label === 'near breach') nearBreachCount++;
    else if (c.label === 'paused') pausedCount++;
    else if (c.label === 'no SLA') noSlaCount++;
    else if (c.label === 'SLA not visible to you') unavailableSlaCount++;

    if (r.sla.kind === 'running' && c.remainingMs !== null) {
      if (nearest === null || c.remainingMs < nearest.remainingMs) {
        nearest = { requestKey: r.key, remainingMs: c.remainingMs };
      }
    }

    const ownOrgs = new Map<string, string>();
    for (const o of r.organizations) if (!ownOrgs.has(o.id)) ownOrgs.set(o.id, o.name);
    if (ownOrgs.size === 0) noOrganizationCount++;
    for (const [id, name] of ownOrgs) {
      const entry = orgs.get(id);
      if (entry) entry.requestCount++;
      else orgs.set(id, { name, requestCount: 1 });
    }
    rows.push({
      key: r.key,
      slaLabel: c.label,
      remainingMs: c.remainingMs,
      organizationNames: [...ownOrgs.values()].sort(textOrder),
    });
  }

  const orgList = [...orgs.entries()]
    .sort(([ia, a], [ib, b]) => textOrder(a.name, b.name) || textOrder(ia, ib))
    .map(([, v]) => ({ name: v.name, requestCount: v.requestCount }));

  const openCount = open.length;
  const distinctOrganizationCount = orgs.size;
  const score =
    openCount * SCORE_WEIGHTS.openRequest + slaPoints + distinctOrganizationCount * SCORE_WEIGHTS.organization;
  const level = levelForScore(score, openCount);
  const impliedLevel = levelForPriority(input.bugPriorityName, input.bugPriorityId);
  const priorityRecognised = impliedLevel !== null;
  const mismatch = impliedLevel !== null && rank(level) > rank(impliedLevel);

  return {
    openCount,
    resolvedCount,
    breachedCount,
    nearBreachCount,
    pausedCount,
    noSlaCount,
    unavailableSlaCount,
    rows,
    organizations: orgList,
    distinctOrganizationCount,
    noOrganizationCount,
    nearestBreach: nearest,
    score,
    level,
    priorityRecognised,
    impliedLevel,
    mismatch,
  };
}

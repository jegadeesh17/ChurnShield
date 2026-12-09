import type { ImpactLevel } from './types';

const RANKS: Record<ImpactLevel, number> = { None: 0, Low: 1, Medium: 2, High: 3, Critical: 4 };

const PRIORITY_LEVELS: Record<string, ImpactLevel> = {
  highest: 'Critical',
  blocker: 'Critical',
  critical: 'Critical',
  high: 'High',
  major: 'High',
  medium: 'Medium',
  low: 'Low',
  minor: 'Low',
  lowest: 'Low',
  trivial: 'Low',
};

export function rank(level: ImpactLevel): number {
  return RANKS[level];
}

/** Level implied by a Jira priority name, or null when the name is not recognised. */
export function levelForPriority(name: string | null): ImpactLevel | null {
  if (name === null) return null;
  const key = name.trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(PRIORITY_LEVELS, key) ? PRIORITY_LEVELS[key] : null;
}

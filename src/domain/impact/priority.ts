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

/** Jira's five system priorities keep these ids when they are renamed or translated. */
const SYSTEM_PRIORITY_LEVELS: Record<string, ImpactLevel> = {
  '1': 'Critical',
  '2': 'High',
  '3': 'Medium',
  '4': 'Low',
  '5': 'Low',
};

export function rank(level: ImpactLevel): number {
  return RANKS[level];
}

/**
 * Level implied by a Jira priority: the name first, then the system priority id 1 to 5.
 * Null when neither is recognised (a custom priority, or no priority).
 */
export function levelForPriority(name: string | null, id: string | null = null): ImpactLevel | null {
  if (name !== null) {
    const key = name.trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(PRIORITY_LEVELS, key)) return PRIORITY_LEVELS[key];
  }
  if (id === null) return null;
  const idKey = id.trim();
  return Object.prototype.hasOwnProperty.call(SYSTEM_PRIORITY_LEVELS, idKey) ? SYSTEM_PRIORITY_LEVELS[idKey] : null;
}

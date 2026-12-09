import { describe, expect, it } from 'vitest';
import { computeImpact, levelForPriority } from '../../../src/domain/impact';
import type { ImpactRequest } from '../../../src/domain/impact';

describe('priority mapping (AC-6, AC-10)', () => {
  const table: [string, string][] = [
    ['Highest', 'Critical'], ['Blocker', 'Critical'], ['Critical', 'Critical'],
    ['High', 'High'], ['Major', 'High'],
    ['Medium', 'Medium'],
    ['Low', 'Low'], ['Minor', 'Low'], ['Lowest', 'Low'], ['Trivial', 'Low'],
  ];
  it.each(table)('%s implies %s', (name, level) => {
    expect(levelForPriority(name)).toBe(level);
  });

  it('trims and ignores case', () => {
    expect(levelForPriority('  hIgH ')).toBe('High');
  });

  it('returns null for unknown or missing names', () => {
    expect(levelForPriority('Urgent')).toBeNull();
    expect(levelForPriority('')).toBeNull();
    expect(levelForPriority(null)).toBeNull();
    expect(levelForPriority('constructor')).toBeNull();
  });
});

const NOW = Date.UTC(2026, 11, 15, 10, 0, 0);
const many = (n: number): ImpactRequest[] =>
  Array.from({ length: n }, (_, i) => ({
    key: `SUP-${i + 1}`, statusCategory: 'new' as const, sla: { kind: 'none' as const },
    organizations: [{ id: `o${i}`, name: `Org ${i}` }],
  }));

describe('mismatch (AC-7, AC-10)', () => {
  it('is true when level outranks the implied level', () => {
    const r = computeImpact({ evaluatedAtMs: NOW, bugPriorityName: 'Low', requests: many(4) });
    expect(r.level).toBe('Critical');
    expect(r.impliedLevel).toBe('Low');
    expect(r.mismatch).toBe(true);
  });

  it('is false when level equals the implied level', () => {
    const r = computeImpact({ evaluatedAtMs: NOW, bugPriorityName: 'Critical', requests: many(4) });
    expect(r.mismatch).toBe(false);
  });

  it('is false when the level is below the implied level', () => {
    const r = computeImpact({ evaluatedAtMs: NOW, bugPriorityName: 'Highest', requests: many(1) });
    expect(r.level).toBe('Low');
    expect(r.mismatch).toBe(false);
  });

  it('shows the level but no mismatch for an unrecognised priority', () => {
    const r = computeImpact({ evaluatedAtMs: NOW, bugPriorityName: 'Urgent', requests: many(4) });
    expect(r.priorityRecognised).toBe(false);
    expect(r.impliedLevel).toBeNull();
    expect(r.mismatch).toBe(false);
    expect(r.level).toBe('Critical');
  });

  it('treats a missing priority as unrecognised', () => {
    const r = computeImpact({ evaluatedAtMs: NOW, bugPriorityName: null, requests: many(4) });
    expect(r.priorityRecognised).toBe(false);
    expect(r.mismatch).toBe(false);
  });

  it('has no mismatch when there are no open requests', () => {
    const r = computeImpact({ evaluatedAtMs: NOW, bugPriorityName: 'Low', requests: [] });
    expect(r.level).toBe('None');
    expect(r.mismatch).toBe(false);
  });
});

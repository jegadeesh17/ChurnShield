import { describe, expect, it } from 'vitest';
import { computeImpact, levelForPriority } from '../../../src/domain/impact';
import type { ImpactRequest } from '../../../src/domain/impact';

const table: [string, string][] = [
  ['Highest', 'Critical'], ['Blocker', 'Critical'], ['Critical', 'Critical'],
  ['High', 'High'], ['Major', 'High'],
  ['Medium', 'Medium'],
  ['Low', 'Low'], ['Minor', 'Low'], ['Lowest', 'Low'], ['Trivial', 'Low'],
];

describe('priority mapping (AC-6, AC-10)', () => {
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

describe('priority mapping by system id (AC-71, AC-72, RC-02)', () => {
  it.each(table)('%s keeps its level when the id is absent (RC-02)', (name, level) => {
    expect(levelForPriority(name)).toBe(level);
    expect(levelForPriority(name, null)).toBe(level);
  });

  it.each(table)('%s keeps its level whatever the id says: the name wins (RC-02)', (name, level) => {
    for (const id of ['1', '2', '3', '4', '5', '10001', 'abc', '']) {
      expect(levelForPriority(name, id)).toBe(level);
    }
  });

  it.each([
    ['1', 'Critical'], ['2', 'High'], ['3', 'Medium'], ['4', 'Low'], ['5', 'Low'],
  ])('an unknown name with system id %s maps to %s (AC-71)', (id, level) => {
    expect(levelForPriority('Zzz', id)).toBe(level);
    expect(levelForPriority('', id)).toBe(level);
    expect(levelForPriority(null, id)).toBe(level);
  });

  it('maps translated system priorities by id (AC-71)', () => {
    expect(levelForPriority('Niedrig', '4')).toBe('Low');
    expect(levelForPriority('Höchste', '1')).toBe('Critical');
    expect(levelForPriority('Hoch', '2')).toBe('High');
    expect(levelForPriority('Mittel', '3')).toBe('Medium');
    expect(levelForPriority('Niedrigste', '5')).toBe('Low');
  });

  it('does not recognise a custom id or an id outside 1 to 5 (AC-72)', () => {
    for (const id of ['10001', '10000', '0', '6', '9', '11', '-1', '1.5', '01', 'abc', '', '1 2', 'constructor', '__proto__']) {
      expect(levelForPriority('P3', id), `id ${JSON.stringify(id)}`).toBeNull();
    }
  });

  it('tolerates surrounding whitespace in the id', () => {
    expect(levelForPriority('Niedrig', ' 4 ')).toBe('Low');
  });

  it('does not recognise a null name with a null id', () => {
    expect(levelForPriority(null, null)).toBeNull();
    expect(levelForPriority(null)).toBeNull();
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
    const r = computeImpact({ evaluatedAtMs: NOW, bugPriorityName: 'Low', bugPriorityId: null, requests: many(4) });
    expect(r.level).toBe('Critical');
    expect(r.impliedLevel).toBe('Low');
    expect(r.mismatch).toBe(true);
  });

  it('is false when level equals the implied level', () => {
    const r = computeImpact({ evaluatedAtMs: NOW, bugPriorityName: 'Critical', bugPriorityId: null, requests: many(4) });
    expect(r.mismatch).toBe(false);
  });

  it('is false when the level is below the implied level', () => {
    const r = computeImpact({ evaluatedAtMs: NOW, bugPriorityName: 'Highest', bugPriorityId: null, requests: many(1) });
    expect(r.level).toBe('Low');
    expect(r.mismatch).toBe(false);
  });

  it('shows the level but no mismatch for an unrecognised priority', () => {
    const r = computeImpact({ evaluatedAtMs: NOW, bugPriorityName: 'Urgent', bugPriorityId: null, requests: many(4) });
    expect(r.priorityRecognised).toBe(false);
    expect(r.impliedLevel).toBeNull();
    expect(r.mismatch).toBe(false);
    expect(r.level).toBe('Critical');
  });

  it('treats a missing priority as unrecognised', () => {
    const r = computeImpact({ evaluatedAtMs: NOW, bugPriorityName: null, bugPriorityId: null, requests: many(4) });
    expect(r.priorityRecognised).toBe(false);
    expect(r.mismatch).toBe(false);
  });

  it('has no mismatch when there are no open requests', () => {
    const r = computeImpact({ evaluatedAtMs: NOW, bugPriorityName: 'Low', bugPriorityId: null, requests: [] });
    expect(r.level).toBe('None');
    expect(r.mismatch).toBe(false);
  });

  it("shows a mismatch for 'Niedrig' with id 4 when the level is above Low (AC-71)", () => {
    const r = computeImpact({ evaluatedAtMs: NOW, bugPriorityName: 'Niedrig', bugPriorityId: '4', requests: many(4) });
    expect(r.priorityRecognised).toBe(true);
    expect(r.impliedLevel).toBe('Low');
    expect(r.mismatch).toBe(true);
  });

  it('has no mismatch for a translated Low priority when the level is Low (AC-71)', () => {
    const r = computeImpact({ evaluatedAtMs: NOW, bugPriorityName: 'Niedrig', bugPriorityId: '4', requests: many(1) });
    expect(r.level).toBe('Low');
    expect(r.mismatch).toBe(false);
  });

  it("has no mismatch for 'Höchste' with id 1 at any level (AC-71)", () => {
    const r = computeImpact({ evaluatedAtMs: NOW, bugPriorityName: 'Höchste', bugPriorityId: '1', requests: many(4) });
    expect(r.impliedLevel).toBe('Critical');
    expect(r.mismatch).toBe(false);
  });

  it("shows the level but no mismatch for 'P3' with id 10001 (AC-10, AC-72)", () => {
    const r = computeImpact({ evaluatedAtMs: NOW, bugPriorityName: 'P3', bugPriorityId: '10001', requests: many(4) });
    expect(r.level).toBe('Critical');
    expect(r.priorityRecognised).toBe(false);
    expect(r.impliedLevel).toBeNull();
    expect(r.mismatch).toBe(false);
  });

  it('treats a null name and a null id as unrecognised (AC-10)', () => {
    const r = computeImpact({ evaluatedAtMs: NOW, bugPriorityName: null, bugPriorityId: null, requests: many(4) });
    expect(r.priorityRecognised).toBe(false);
    expect(r.mismatch).toBe(false);
  });

  it('lets a recognised name win over a conflicting system id (RC-02)', () => {
    const r = computeImpact({ evaluatedAtMs: NOW, bugPriorityName: 'Low', bugPriorityId: '1', requests: many(4) });
    expect(r.impliedLevel).toBe('Low');
    expect(r.mismatch).toBe(true);
  });

  it('scores the same whatever the priority id is (RC-04)', () => {
    const a = computeImpact({ evaluatedAtMs: NOW, bugPriorityName: 'Low', bugPriorityId: null, requests: many(4) });
    const b = computeImpact({ evaluatedAtMs: NOW, bugPriorityName: 'Niedrig', bugPriorityId: '4', requests: many(4) });
    expect(b.score).toBe(a.score);
    expect(b.level).toBe(a.level);
  });
});

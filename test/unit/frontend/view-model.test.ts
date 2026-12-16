import { describe, expect, it } from 'vitest';
import { computeImpact, type ImpactRequest } from '../../../src/domain/impact';
import type { PanelResult } from '../../../src/services/impact-service';
import {
  canFindMatches,
  emptyDetailText,
  findMatchesPrompt,
  formatDuration,
  formatEvaluatedAt,
  toFindMatchesViewModel,
  toPanelViewModel,
  VIEWER_NOTICE,
  type RovoState,
} from '../../../src/frontend/view-model';

const NOW = Date.UTC(2026, 11, 15, 10, 0, 0);
const H = 3_600_000;

const req = (key: string, extra: Partial<ImpactRequest> = {}): ImpactRequest => ({
  key,
  statusCategory: 'new',
  sla: { kind: 'none' },
  organizations: [],
  ...extra,
});

const ok = (
  requests: ImpactRequest[],
  priority: string | null = 'Low',
  truncated = false,
  priorityId: string | null = null,
): PanelResult => ({
  state: 'ok',
  bugKey: 'ENG-1',
  priorityName: priority,
  impact: computeImpact({ evaluatedAtMs: NOW, bugPriorityName: priority, bugPriorityId: priorityId, requests }),
  evaluatedAt: new Date(NOW).toISOString(),
  truncated,
});

const okView = (r: PanelResult) => {
  const v = toPanelViewModel(r);
  if (v.kind !== 'ok') throw new Error('expected ok view');
  return v;
};

describe('formatDuration', () => {
  it.each([
    [90 * 60_000, '1 h 30 m'],
    [2 * H, '2 h'],
    [45 * 60_000, '45 m'],
    [10_000, 'less than 1 m'],
    [23 * H, '23 h'],
  ])('%i ms is %s', (ms, text) => expect(formatDuration(ms)).toBe(text));
});

describe('panel view model', () => {
  it('shows the open linked request count (AC-1)', () => {
    expect(okView(ok([req('SUP-1'), req('SUP-2'), req('SUP-3')])).openCountText).toBe('3');
  });

  it('shows breached and near-breach counts (AC-2)', () => {
    const v = okView(
      ok([
        req('SUP-1', { sla: { kind: 'breached' } }),
        req('SUP-2', { sla: { kind: 'running', breachAtMs: NOW + H } }),
        req('SUP-3', { sla: { kind: 'running', breachAtMs: NOW + 20 * H } }),
      ]),
    );
    expect(v.breachedText).toBe('1');
    expect(v.nearBreachText).toBe('1');
  });

  it('labels a request without an SLA (AC-3)', () => {
    const v = okView(ok([req('SUP-1')]));
    expect(v.rows[0].slaLabel).toBe('no SLA');
  });

  it('shows the priority name and impact level (AC-6)', () => {
    const v = okView(ok([req('SUP-1')], 'Medium'));
    expect(v.priorityText).toBe('Medium');
    expect(v.impactLevel).toBe('Low');
  });

  it('shows No priority when the bug has none', () => {
    expect(okView(ok([req('SUP-1')], null)).priorityText).toBe('No priority');
  });

  it('shows the mismatch warning only when mismatch is true (AC-7)', () => {
    const many = Array.from({ length: 4 }, (_, i) =>
      req(`SUP-${i + 1}`, { organizations: [{ id: `o${i}`, name: `Org ${i}` }] }),
    );
    const flagged = okView(ok(many, 'Low'));
    expect(flagged.showMismatch).toBe(true);
    expect(flagged.mismatchText).toBe('Priority mismatch');
    expect(flagged.mismatchLine).toBe('Jira priority Low suggests Low impact; customer impact is Critical.'); // AC-65
    expect(flagged.whyText).toBe(
      'Why Critical: 4 open requests\u00a0\u00d7\u00a01 + 4 organizations\u00a0\u00d7\u00a02 = 12 (Critical is 12 or more).', // AC-62
    );
    const clear = okView(ok(many, 'Critical'));
    expect(clear.showMismatch).toBe(false);
    expect(clear.mismatchText).toBeNull();
  });

  it('says the priority is not recognised and shows no warning (AC-10)', () => {
    const v = okView(ok([req('SUP-1')], 'Urgent'));
    expect(v.priorityNote).toBe("Priority 'Urgent' is not recognised, so no mismatch check was made.");
    expect(v.showMismatch).toBe(false);
    expect(v.impactLevel).toBe('Low');
  });

  it('warns about a mismatch for a translated priority recognised by its system id, with no note (AC-71)', () => {
    const many = Array.from({ length: 4 }, (_, i) =>
      req(`SUP-${i + 1}`, { organizations: [{ id: `o${i}`, name: `Org ${i}` }] }),
    );
    const v = okView(ok(many, 'Niedrig', false, '4'));
    expect(v.showMismatch).toBe(true);
    expect(v.mismatchLine).toBe('Jira priority Niedrig suggests Low impact; customer impact is Critical.');
    expect(v.priorityNote).toBeNull();
  });

  it('shows the not-recognised note for a custom priority id (AC-72)', () => {
    const v = okView(ok([req('SUP-1')], 'P3', false, '10001'));
    expect(v.showMismatch).toBe(false);
    expect(v.priorityNote).toBe("Priority 'P3' is not recognised, so no mismatch check was made.");
  });

  it('has no priority note for a recognised priority', () => {
    expect(okView(ok([req('SUP-1')], 'Low')).priorityNote).toBeNull();
  });

  it('lists organizations with counts and the no-organization line separately (AC-29, AC-30)', () => {
    const a = { id: 'a', name: 'Acme' };
    const b = { id: 'b', name: 'Beta' };
    const v = okView(
      ok([req('SUP-1', { organizations: [a] }), req('SUP-2', { organizations: [b] }), req('SUP-3', { organizations: [a] }), req('SUP-4')]),
    );
    expect(v.organizationCountText).toBe('2');
    expect(v.organizations).toEqual([
      { name: 'Acme', countText: '2', requestsText: '2 requests' },
      { name: 'Beta', countText: '1', requestsText: '1 request' },
    ]);
    expect(v.noOrganizationText).toBe('No organization: 1');
    expect(v.rows.find((r) => r.key === 'SUP-4')?.organizationsText).toBe('No organization');
  });

  it('has no no-organization line when every request has one', () => {
    const v = okView(ok([req('SUP-1', { organizations: [{ id: 'a', name: 'Acme' }] })]));
    expect(v.noOrganizationText).toBeNull();
  });

  it('shows the nearest breach as key and remaining time (AC-31)', () => {
    const v = okView(ok([req('R1', { sla: { kind: 'running', breachAtMs: NOW + 90 * 60_000 } })]));
    expect(v.nearestBreachText).toBe('R1 in 1 h 30 m');
  });

  it('shows No running SLA when nothing is running (AC-31)', () => {
    expect(okView(ok([req('SUP-1')])).nearestBreachText).toBe('No running SLA');
  });

  it('says the running SLA is not visible to you when some SLAs are hidden and none is running (AC-31, AC-74)', () => {
    const v = okView(ok([req('SUP-1', { sla: { kind: 'unavailable' } }), req('SUP-2')]));
    expect(v.nearestBreachText).toBe('No running SLA visible to you');
    expect(v.nearestBreachLine).toBe('No running SLA visible to you');
  });

  it('still names a visible nearest breach when other SLAs are hidden (AC-31, AC-74)', () => {
    const v = okView(
      ok([req('SUP-1', { sla: { kind: 'unavailable' } }), req('R1', { sla: { kind: 'running', breachAtMs: NOW + 45 * 60_000 } })]),
    );
    expect(v.nearestBreachLine).toBe('Nearest SLA breach: R1 in 45 m');
  });

  it('shows the viewer notice in every state (AC-12)', () => {
    const states: PanelResult[] = [
      ok([req('SUP-1')]),
      { state: 'jsm-missing' },
      { state: 'not-engineering' },
      { state: 'not-visible' },
      { state: 'error', retryable: true, message: 'x' },
    ];
    for (const s of states) expect(toPanelViewModel(s).notice).toBe(VIEWER_NOTICE);
    expect(VIEWER_NOTICE).toBe('Figures are based on customer requests you can view.');
  });

  it('shows the Jira Service Management requirement as information, not an error (AC-40)', () => {
    expect(toPanelViewModel({ state: 'jsm-missing' })).toMatchObject({
      kind: 'info',
      message: 'ChurnShield needs Jira Service Management, and your account needs access to it.',
    });
  });

  it('shows a retryable error with no figures (AC-44)', () => {
    const v = toPanelViewModel({ state: 'error', retryable: true, message: 'ignored raw text' });
    expect(v).toMatchObject({ kind: 'error', retry: true, message: 'Could not load customer requests. Try again.' });
    expect(Object.keys(v)).not.toContain('openCountText');
  });

  it('explains non-engineering and not-visible work items', () => {
    expect(toPanelViewModel({ state: 'not-engineering' })).toMatchObject({ message: 'ChurnShield analyses engineering work items.' });
    expect(toPanelViewModel({ state: 'not-visible' })).toMatchObject({ message: 'You cannot view this work item.' });
  });

  it('shows "No linked customer requests" when nothing is linked (AC-45)', () => {
    const v = okView(ok([]));
    expect(v.empty).toEqual({ title: 'No linked customer requests', detail: null });
    expect(toFindMatchesViewModel('ENG-1', 'available').showButton).toBe(true);
  });

  it('shows "No open customer requests" and the resolved count when all are resolved (AC-46)', () => {
    const v = okView(ok([req('SUP-1', { statusCategory: 'done' }), req('SUP-2', { statusCategory: 'done' })]));
    expect(v.empty).toEqual({ title: 'No open customer requests', detail: '2 resolved linked requests' });
    expect(okView(ok([req('SUP-1', { statusCategory: 'done' })])).empty?.detail).toBe('1 resolved linked request');
  });

  it('shows no empty state when there are open requests', () => {
    expect(okView(ok([req('SUP-1'), req('SUP-2', { statusCategory: 'done' })])).empty).toBeNull();
  });

  it('shows the engineering-only text with no score, level or table for a request (AC-47)', () => {
    const v = toPanelViewModel({ state: 'not-engineering' });
    expect(v).toMatchObject({ kind: 'info', message: 'ChurnShield analyses engineering work items.' });
    expect(Object.keys(v)).not.toContain('impactLevel');
    expect(Object.keys(v)).not.toContain('rows');
  });

  it('shows "You cannot view this work item." for a work item the user cannot view', () => {
    const v = toPanelViewModel({ state: 'not-visible' });
    expect(v).toMatchObject({ kind: 'info', message: 'You cannot view this work item.', notice: VIEWER_NOTICE });
    expect(Object.keys(v)).not.toContain('impactLevel');
  });

  it('adds a note when linked items were left out (AC-88)', () => {
    expect(okView(ok([req('SUP-1')], 'Low', true)).truncatedNote).toBe(
      'Some linked items are not included: the figures cover at most 50 customer requests among the first 200 linked work items.',
    );
    expect(okView(ok([req('SUP-1')], 'Low', false)).truncatedNote).toBeNull();
  });

  it('has no SLA-not-visible line when every SLA is visible (AC-74)', () => {
    expect(okView(ok([req('SUP-1'), req('SUP-2', { sla: { kind: 'breached' } })])).unavailableSlaText).toBeNull();
  });

  it('says "1 request" for one request whose SLA is not visible (AC-74)', () => {
    const v = okView(ok([req('SUP-1', { sla: { kind: 'unavailable' } }), req('SUP-2')]));
    expect(v.unavailableSlaText).toBe('SLA not visible to you: 1 request (no SLA points counted).');
  });

  it('says "N requests" for several requests whose SLA is not visible (AC-74)', () => {
    const v = okView(
      ok([
        req('SUP-1', { sla: { kind: 'unavailable' } }),
        req('SUP-2', { sla: { kind: 'unavailable' } }),
        req('SUP-3', { sla: { kind: 'unavailable' } }),
        req('SUP-4', { sla: { kind: 'breached' } }),
      ]),
    );
    expect(v.unavailableSlaText).toBe('SLA not visible to you: 3 requests (no SLA points counted).');
    expect(v.breachedText).toBe('1');
    expect(v.nearBreachText).toBe('0');
  });

  it('labels a request whose SLA is not visible and gives it no remaining time (AC-11)', () => {
    const v = okView(ok([req('SUP-1', { sla: { kind: 'unavailable' } })]));
    expect(v.rows[0]).toMatchObject({ key: 'SUP-1', slaLabel: 'SLA not visible to you', remainingText: 'Not applicable' });
  });

  it('is pure: the same result gives the same view', () => {
    const r = ok([req('SUP-1')]);
    expect(toPanelViewModel(r)).toEqual(toPanelViewModel(r));
  });
});

describe('empty state detail follows whether Find hidden matches is available (AC-45)', () => {
  const none = { title: 'No linked customer requests', detail: null };
  const POINTER = 'Select "Find hidden matches" below to look for requests that describe the same problem.';
  const PLAIN = 'No customer requests are linked to this bug yet.';

  it('points to the button when it is available', () => {
    expect(emptyDetailText(none, true)).toBe(POINTER);
  });

  it('says only that nothing is linked when the button is not available', () => {
    expect(emptyDetailText(none, false)).toBe(PLAIN);
  });

  it('keeps the resolved count for the all-resolved state, whatever the button does', () => {
    const resolved = { title: 'No open customer requests', detail: '2 resolved linked requests' };
    expect(emptyDetailText(resolved, true)).toBe('2 resolved linked requests');
    expect(emptyDetailText(resolved, false)).toBe('2 resolved linked requests');
  });

  it.each<[RovoState, boolean]>([
    ['checking', false],
    ['unavailable', false],
    ['available', true],
    ['rejected', true],
  ])('canFindMatches for Rovo state %s is %s', (state, expected) => {
    expect(canFindMatches('ENG-1', state)).toBe(expected);
  });

  it('cannot find matches before the work item key is known', () => {
    expect(canFindMatches(null, 'available')).toBe(false);
  });
});

describe('findMatchesPrompt', () => {
  it('names the bug key in the exact starting message (AC-13)', () => {
    expect(findMatchesPrompt('ENG-42')).toBe(
      'Find open customer requests that describe the same problem as bug ENG-42 and are not linked to it yet.',
    );
  });
});

describe('toFindMatchesViewModel (AC-43)', () => {
  const helper = 'Opens Rovo chat. Requires Rovo.';
  const prompt = findMatchesPrompt('ENG-42');

  it('shows the button and the helper text when Rovo is available', () => {
    expect(toFindMatchesViewModel('ENG-42', 'available')).toEqual({
      showButton: true,
      helperText: helper,
      manualInstruction: null,
      manualPrompt: null,
    });
  });

  it('shows no button, only a checking text, until Rovo answers', () => {
    expect(toFindMatchesViewModel('ENG-42', 'checking')).toEqual({
      showButton: false,
      helperText: 'Checking whether Rovo is available.',
      manualInstruction: null,
      manualPrompt: null,
    });
  });

  it('says Rovo is not available, with no button and no instruction to open Rovo chat, when Rovo is unavailable', () => {
    const vm = toFindMatchesViewModel('ENG-42', 'unavailable');
    expect(vm).toEqual({
      showButton: false,
      helperText: 'Rovo is not available for you on this site. Find hidden matches needs Rovo.',
      manualInstruction: null,
      manualPrompt: null,
    });
    expect(vm.helperText).not.toContain('Open Rovo chat');
  });

  it('keeps the button and adds the manual instructions when rovo.open rejects', () => {
    expect(toFindMatchesViewModel('ENG-42', 'rejected')).toEqual({
      showButton: true,
      helperText: helper,
      manualInstruction: 'Open Rovo chat, choose ChurnShield, and paste:',
      manualPrompt: prompt,
    });
  });

  it('leaves the impact figures present in every Rovo state', () => {
    const result = ok([req('SUP-1'), req('SUP-2')]);
    const states: RovoState[] = ['checking', 'available', 'unavailable', 'rejected'];
    for (const s of states) {
      toFindMatchesViewModel('ENG-1', s);
      const v = okView(result);
      expect(v.kind).toBe('ok');
      expect(v.openCountText).toBe('2');
    }
  });
});

describe('panel texts', () => {
  it('shows the evaluation time as a readable UTC time, not an ISO string', () => {
    expect(okView(ok([req('SUP-1')])).evaluatedAtText).toBe('Evaluated at 15 Dec 2026, 10:00\u00a0UTC');
  });

  it('formats the evaluation time in UTC whatever the machine time zone', () => {
    expect(formatEvaluatedAt('2026-01-05T23:07:09.000Z')).toBe('Evaluated at 5 Jan 2026, 23:07\u00a0UTC');
  });

  it('does not show a raw or invalid time string', () => {
    expect(formatEvaluatedAt('not a time')).toBe('Evaluation time unavailable');
  });

  it('says "Not applicable" instead of leaving the remaining-time cell empty', () => {
    const v = okView(ok([req('SUP-1'), req('SUP-2', { sla: { kind: 'running', breachAtMs: NOW + 45 * 60_000 } })]));
    expect(v.rows.find((r) => r.key === 'SUP-1')?.remainingText).toBe('Not applicable');
    expect(v.rows.find((r) => r.key === 'SUP-2')?.remainingText).toBe('45 m');
  });

  it('reads "No running SLA" on its own, and labels a real nearest breach', () => {
    expect(okView(ok([req('SUP-1')])).nearestBreachLine).toBe('No running SLA');
    const v = okView(ok([req('R1', { sla: { kind: 'running', breachAtMs: NOW + 90 * 60_000 } })]));
    expect(v.nearestBreachLine).toBe('Nearest SLA breach: R1 in 1 h 30 m');
  });

  it('uses the singular "request" for one request in an organization', () => {
    const a = { id: 'a', name: 'Acme' };
    const v = okView(ok([req('SUP-1', { organizations: [a] })]));
    expect(v.organizations[0]?.requestsText).toBe('1 request');
  });
});

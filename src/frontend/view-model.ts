import type { PanelResult } from '../services/impact-service';
import { REQUIRES_JSM, messageFor } from '../shared/messages';
import { MAX_LINKED_REQUESTS } from '../config';

export const VIEWER_NOTICE = 'Figures are based on customer requests you can view.';
export const MISMATCH_TEXT = 'Priority mismatch';
export const NO_RUNNING_SLA = 'No running SLA';
export const NO_ORGANIZATION = 'No organization';

export interface PanelRowView {
  key: string;
  slaLabel: string;
  remainingText: string;
  organizationsText: string;
}

export type PanelViewModel =
  | { kind: 'info'; message: string; notice: string }
  | { kind: 'error'; message: string; retry: true; notice: string }
  | {
      kind: 'ok';
      notice: string;
      evaluatedAtText: string;
      openCountText: string;
      resolvedCountText: string;
      breachedText: string;
      nearBreachText: string;
      priorityText: string;
      impactLevel: string;
      empty: { title: string; detail: string | null } | null;
      showMismatch: boolean;
      mismatchText: string | null;
      priorityNote: string | null;
      organizationCountText: string;
      organizations: { name: string; countText: string }[];
      noOrganizationText: string | null;
      nearestBreachText: string;
      rows: PanelRowView[];
      truncatedNote: string | null;
    };

/** "1 h 30 m", "45 m", "2 h". */
export function formatDuration(ms: number): string {
  const totalMinutes = Math.floor(ms / 60_000);
  if (totalMinutes < 1) return 'less than 1 m';
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h === 0) return `${m} m`;
  return m === 0 ? `${h} h` : `${h} h ${m} m`;
}

/** AC-45 and AC-46: what to say instead of figures when no open request is linked. */
function emptyState(openCount: number, resolvedCount: number): { title: string; detail: string | null } | null {
  if (openCount > 0) return null;
  if (resolvedCount === 0) return { title: 'No linked customer requests', detail: null };
  return {
    title: 'No open customer requests',
    detail: `${resolvedCount} resolved linked request${resolvedCount === 1 ? '' : 's'}`,
  };
}

export function toPanelViewModel(result: PanelResult): PanelViewModel {
  const notice = VIEWER_NOTICE;
  switch (result.state) {
    case 'jsm-missing':
      return { kind: 'info', message: REQUIRES_JSM, notice };
    case 'not-engineering':
      return { kind: 'info', message: messageFor('not-engineering'), notice };
    case 'not-visible':
      return { kind: 'info', message: messageFor('not-visible'), notice };
    case 'error':
      return { kind: 'error', message: messageFor('transient'), retry: true, notice };
    case 'ok': {
      const i = result.impact;
      const nearest = i.nearestBreach;
      return {
        kind: 'ok',
        notice,
        evaluatedAtText: `Evaluated at ${result.evaluatedAt}`,
        openCountText: String(i.openCount),
        resolvedCountText: String(i.resolvedCount),
        breachedText: String(i.breachedCount),
        nearBreachText: String(i.nearBreachCount),
        priorityText: result.priorityName ?? 'No priority',
        impactLevel: i.level,
        empty: emptyState(i.openCount, i.resolvedCount),
        showMismatch: i.mismatch,
        mismatchText: i.mismatch ? MISMATCH_TEXT : null,
        priorityNote: i.priorityRecognised
          ? null
          : `Priority '${result.priorityName ?? 'No priority'}' is not recognised, so no mismatch check was made.`,
        organizationCountText: String(i.distinctOrganizationCount),
        organizations: i.organizations.map((o) => ({ name: o.name, countText: String(o.requestCount) })),
        noOrganizationText: i.noOrganizationCount > 0 ? `${NO_ORGANIZATION}: ${i.noOrganizationCount}` : null,
        nearestBreachText: nearest ? `${nearest.requestKey} in ${formatDuration(nearest.remainingMs)}` : NO_RUNNING_SLA,
        rows: i.rows.map((r) => ({
          key: r.key,
          slaLabel: r.slaLabel,
          remainingText: r.remainingMs === null ? '' : formatDuration(r.remainingMs),
          organizationsText: r.organizationNames.length > 0 ? r.organizationNames.join(', ') : NO_ORGANIZATION,
        })),
        truncatedNote: result.truncated
          ? `Only the first ${MAX_LINKED_REQUESTS} linked requests were evaluated.`
          : null,
      };
    }
  }
}

export const FIND_MATCHES_LABEL = 'Find hidden matches';
export const ROVO_HELPER_TEXT = 'Opens Rovo chat. Requires Rovo.';
export const ROVO_MANUAL_INSTRUCTION = 'Open Rovo chat, choose ChurnShield, and paste:';

/** The first message sent to the ChurnShield agent for a bug (AC-13). */
export function findMatchesPrompt(bugKey: string): string {
  return `Find open customer requests that describe the same problem as bug ${bugKey} and are not linked to it yet.`;
}

export type RovoState = 'available' | 'unavailable' | 'rejected';

export interface FindMatchesViewModel {
  showButton: boolean;
  helperText: string;
  manualInstruction: string | null;
  manualPrompt: string | null;
}

/** Rovo availability never affects the impact figures (AC-43). */
export function toFindMatchesViewModel(bugKey: string, rovoState: RovoState): FindMatchesViewModel {
  const manual = rovoState !== 'available';
  return {
    showButton: rovoState !== 'unavailable',
    helperText: ROVO_HELPER_TEXT,
    manualInstruction: manual ? ROVO_MANUAL_INSTRUCTION : null,
    manualPrompt: manual ? findMatchesPrompt(bugKey) : null,
  };
}

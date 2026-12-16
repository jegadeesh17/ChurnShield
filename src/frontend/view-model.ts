import { LEVEL_MIN_SCORE, SCORE_WEIGHTS } from '../domain/impact';
import type { ImpactResult } from '../domain/impact';
import type { PanelResult } from '../services/impact-service';
import { REQUIRES_JSM, messageFor } from '../shared/messages';
import { MAX_LINKED_KEYS, MAX_LINKED_REQUESTS } from '../config';

export const VIEWER_NOTICE = 'Figures are based on customer requests you can view.';
export const MISMATCH_TEXT = 'Priority mismatch';
export const NO_RUNNING_SLA = 'No running SLA';
/** AC-74: with some SLAs hidden from the viewer, "none running" would claim more than the viewer can know. */
export const NO_RUNNING_SLA_VISIBLE = 'No running SLA visible to you';
/** AC-65: which way a mismatch points, under the sentence that names the priority and the level. */
export const MISMATCH_DIRECTION_TEXT = 'Customer impact is higher than the Jira priority suggests.';
export const NO_ORGANIZATION = 'No organization';
export const NOT_APPLICABLE = 'Not applicable';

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
      /** "SLA not visible to you: N requests (no SLA points counted)."; null when N is 0. */
      unavailableSlaText: string | null;
      priorityText: string;
      impactLevel: string;
      empty: { title: string; detail: string | null } | null;
      showMismatch: boolean;
      mismatchText: string | null;
      /** "Why <level>: <terms> = <score> (<range>)."; null when the level is None. */
      whyText: string | null;
      /** The sentence that spells out a priority mismatch; null when there is none. */
      mismatchLine: string | null;
      priorityNote: string | null;
      organizationCountText: string;
      organizations: { name: string; countText: string; requestsText: string }[];
      noOrganizationText: string | null;
      nearestBreachText: string;
      /** The full line: a label and the nearest breach, or "No running SLA" on its own. */
      nearestBreachLine: string;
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

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** "15 Dec 2026, 10:00 UTC". UTC, so the text is the same for every viewer and every test machine. */
export function formatEvaluatedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Evaluation time unavailable';
  const pad = (n: number) => String(n).padStart(2, '0');
  const time = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  return `Evaluated at ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${time}\u00a0UTC`;
}

/** AC-74: how many open requests have an SLA the viewer cannot read; nothing to say at 0. */
function unavailableSlaLine(count: number): string | null {
  if (count === 0) return null;
  return `SLA not visible to you: ${count} ${count === 1 ? 'request' : 'requests'} (no SLA points counted).`;
}

/** AC-88: the figures cover at most MAX_LINKED_REQUESTS requests among the first MAX_LINKED_KEYS linked work items. */
export const TRUNCATED_NOTE = `Some linked items are not included: the figures cover at most ${MAX_LINKED_REQUESTS} customer requests among the first ${MAX_LINKED_KEYS} linked work items.`;

export const NO_LINKED_TITLE = 'No linked customer requests';

/** AC-45 and AC-46: what to say instead of figures when no open request is linked. */
function emptyState(openCount: number, resolvedCount: number): { title: string; detail: string | null } | null {
  if (openCount > 0) return null;
  if (resolvedCount === 0) return { title: NO_LINKED_TITLE, detail: null };
  return {
    title: 'No open customer requests',
    detail: `${resolvedCount} resolved linked request${resolvedCount === 1 ? '' : 's'}`,
  };
}

const SCORED_LEVELS = ['Low', 'Medium', 'High', 'Critical'] as const;

function term(count: number, singular: string, plural: string, weight: number): string | null {
  if (count === 0) return null;
  return `${count} ${count === 1 ? singular : plural}\u00a0\u00d7\u00a0${weight}`;
}

/**
 * The two lines that explain a verdict: why the level was reached, and, when the Jira priority is
 * lower, what that priority suggests. Built from the weights and thresholds the score itself uses,
 * so the wording cannot drift from the arithmetic.
 */
export function explainImpact(
  impact: ImpactResult,
  priorityName: string | null,
): { why: string | null; mismatchLine: string | null } {
  const level = impact.level;
  if (level === 'None') return { why: null, mismatchLine: null };

  const terms = [
    term(impact.openCount, 'open request', 'open requests', SCORE_WEIGHTS.openRequest),
    term(impact.breachedCount, 'breached SLA', 'breached SLAs', SCORE_WEIGHTS.breached),
    term(impact.nearBreachCount, 'near-breach SLA', 'near-breach SLAs', SCORE_WEIGHTS.nearBreach),
    term(impact.distinctOrganizationCount, 'organization', 'organizations', SCORE_WEIGHTS.organization),
  ].filter((t): t is string => t !== null);

  const min = LEVEL_MIN_SCORE[level];
  const next = SCORED_LEVELS[SCORED_LEVELS.indexOf(level) + 1];
  const range = next === undefined ? `${min} or more` : `${min} to ${LEVEL_MIN_SCORE[next] - 1}`;
  const why = `Why ${level}: ${terms.join(' + ')} = ${impact.score} (${level} is ${range}).`;

  const mismatchLine =
    impact.mismatch && impact.impliedLevel !== null && priorityName !== null
      ? `Jira priority ${priorityName} suggests ${impact.impliedLevel} impact; customer impact is ${level}.`
      : null;
  return { why, mismatchLine };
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
      const explanation = explainImpact(i, result.priorityName);
      const noRunningSla = i.unavailableSlaCount > 0 ? NO_RUNNING_SLA_VISIBLE : NO_RUNNING_SLA;
      const nearestBreachText = nearest ? `${nearest.requestKey} in ${formatDuration(nearest.remainingMs)}` : noRunningSla;
      return {
        kind: 'ok',
        notice,
        evaluatedAtText: formatEvaluatedAt(result.evaluatedAt),
        openCountText: String(i.openCount),
        resolvedCountText: String(i.resolvedCount),
        breachedText: String(i.breachedCount),
        nearBreachText: String(i.nearBreachCount),
        unavailableSlaText: unavailableSlaLine(i.unavailableSlaCount),
        priorityText: result.priorityName ?? 'No priority',
        impactLevel: i.level,
        empty: emptyState(i.openCount, i.resolvedCount),
        showMismatch: i.mismatch,
        mismatchText: i.mismatch ? MISMATCH_TEXT : null,
        whyText: explanation.why,
        mismatchLine: explanation.mismatchLine,
        priorityNote: i.priorityRecognised
          ? null
          : `Priority '${result.priorityName ?? 'No priority'}' is not recognised, so no mismatch check was made.`,
        organizationCountText: String(i.distinctOrganizationCount),
        organizations: i.organizations.map((o) => ({
          name: o.name,
          countText: String(o.requestCount),
          requestsText: `${o.requestCount} ${o.requestCount === 1 ? 'request' : 'requests'}`,
        })),
        noOrganizationText: i.noOrganizationCount > 0 ? `${NO_ORGANIZATION}: ${i.noOrganizationCount}` : null,
        nearestBreachText,
        nearestBreachLine: nearest ? `Nearest SLA breach: ${nearestBreachText}` : noRunningSla,
        rows: i.rows.map((r) => ({
          key: r.key,
          slaLabel: r.slaLabel,
          remainingText: r.remainingMs === null ? NOT_APPLICABLE : formatDuration(r.remainingMs),
          organizationsText: r.organizationNames.length > 0 ? r.organizationNames.join(', ') : NO_ORGANIZATION,
        })),
        truncatedNote: result.truncated ? TRUNCATED_NOTE : null,
      };
    }
  }
}

export const FIND_MATCHES_LABEL = 'Find hidden matches';
export const ROVO_HELPER_TEXT = 'Opens Rovo chat. Requires Rovo.';
export const ROVO_CHECKING_TEXT = 'Checking whether Rovo is available.';
export const ROVO_UNAVAILABLE_TEXT = 'Rovo is not available for you on this site. Find hidden matches needs Rovo.';
export const ROVO_MANUAL_INSTRUCTION = 'Open Rovo chat, choose ChurnShield, and paste:';

/** The first message sent to the ChurnShield agent for a bug (AC-13). */
export function findMatchesPrompt(bugKey: string): string {
  return `Find open customer requests that describe the same problem as bug ${bugKey} and are not linked to it yet.`;
}

/**
 * `checking` until `rovo.isEnabled` answers; `unavailable` when it says no; `rejected` when the
 * availability check or `rovo.open` fails, so Rovo may still work and the manual route is offered.
 */
export type RovoState = 'checking' | 'available' | 'unavailable' | 'rejected';

export interface FindMatchesViewModel {
  showButton: boolean;
  helperText: string;
  manualInstruction: string | null;
  manualPrompt: string | null;
}

/** Whether the panel offers the Find hidden matches button; false until the work item key and Rovo are both known. */
export function canFindMatches(bugKey: string | null, rovoState: RovoState): boolean {
  return bugKey !== null && toFindMatchesViewModel(bugKey, rovoState).showButton;
}

export const EMPTY_POINTS_TO_FIND_MATCHES = `Select "${FIND_MATCHES_LABEL}" below to look for requests that describe the same problem.`;
export const EMPTY_NOTHING_LINKED = 'No customer requests are linked to this bug yet.';

/**
 * The detail line of an empty state (AC-45). With nothing linked it points to the button only when the
 * button is on the page; the caller passes `canFindMatches`, so the text and the button share one state.
 */
export function emptyDetailText(empty: { title: string; detail: string | null }, findMatchesAvailable: boolean): string | null {
  if (empty.detail !== null) return empty.detail;
  if (empty.title !== NO_LINKED_TITLE) return null;
  return findMatchesAvailable ? EMPTY_POINTS_TO_FIND_MATCHES : EMPTY_NOTHING_LINKED;
}

/** Rovo availability never affects the impact figures (AC-43). */
export function toFindMatchesViewModel(bugKey: string, rovoState: RovoState): FindMatchesViewModel {
  switch (rovoState) {
    case 'checking':
      return { showButton: false, helperText: ROVO_CHECKING_TEXT, manualInstruction: null, manualPrompt: null };
    case 'unavailable':
      return { showButton: false, helperText: ROVO_UNAVAILABLE_TEXT, manualInstruction: null, manualPrompt: null };
    case 'available':
      return { showButton: true, helperText: ROVO_HELPER_TEXT, manualInstruction: null, manualPrompt: null };
    case 'rejected':
      return {
        showButton: true,
        helperText: ROVO_HELPER_TEXT,
        manualInstruction: ROVO_MANUAL_INSTRUCTION,
        manualPrompt: findMatchesPrompt(bugKey),
      };
  }
}

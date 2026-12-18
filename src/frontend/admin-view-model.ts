import type { AdminResult } from '../resolvers/admin';
import type { SeedProgress, SeedStatusView } from '../services/seeder/seeder';
import { SEED_ALREADY_PRESENT, SEED_REMOVING, seedPriorityWarning } from '../shared/messages';

export interface PickerOption {
  label: string;
  value: string;
}

export interface AdminViewInput {
  /** Null until the first status read finishes. */
  status: SeedStatusView | null;
  /** True while a status read or a load or remove loop is running. */
  busy: boolean;
  serviceDeskId: string | null;
  engineeringProjectKey: string | null;
}

export interface AdminViewModel {
  stateText: string | null;
  /** "Uses <service project> (<KEY>) and <engineering project> (<KEY>)." once a load is recorded. */
  targetText: string | null;
  blockedText: string | null;
  /** What to do next, or why Load is disabled; shown as text beside the buttons. */
  selectionHint: string | null;
  /** The pickers are shown only while no load is recorded; a recorded load ignores any pick. */
  showPickers: boolean;
  /** Whether a load step sends the picks. A recorded load supplies its own projects, so it sends neither. */
  sendPicks: boolean;
  serviceOptions: PickerOption[];
  engineeringOptions: PickerOption[];
  selectedService: PickerOption | null;
  selectedEngineering: PickerOption | null;
  pickersEnabled: boolean;
  loadEnabled: boolean;
  removeEnabled: boolean;
  createdLines: string[];
  /** Set when the sample bug ended with a priority that is not Low-equivalent (AC-70). */
  priorityWarningText: string | null;
  foundNotDeletedText: string | null;
}

export const SELECTION_HINT = 'Choose a service project and an engineering project.';

export const PARTIAL_HINT_STARTER = 'Load again to finish it, or remove it.';
export const PARTIAL_HINT_OTHER_ADMIN =
  'Only the administrator who started this load can finish it. Remove demo data works for any Jira administrator.';
export const CHOOSE_PROJECTS_TEXT = 'Choose a service project and an engineering project, then load again.';
export const STATUS_FAILED_TEXT = 'Reading demo data status failed. Something went wrong. Try again.';

const STATE_TEXT: Record<SeedStatusView['state'], string> = {
  none: 'No demo data is loaded.',
  partial: 'Demo data is partly loaded.',
  loaded: SEED_ALREADY_PRESENT,
  removing: SEED_REMOVING,
};

export function formatObservedSla(sla: NonNullable<SeedStatusView['observedSla']>): string {
  const line =
    `Observed SLA states: ${sla.breached} breached, ${sla.nearBreach} near breach, ` +
    `${sla.onTrack} on track, ${sla.paused} paused, ${sla.noSla} no SLA`;
  // Absent in a ledger written before hidden SLAs were counted (AC-74).
  return sla.notVisible !== undefined && sla.notVisible > 0 ? `${line}, ${sla.notVisible} SLA not visible` : line;
}

/** A picker with exactly one choice is pre-selected; with none or several it starts empty. */
export function defaultSelection(status: SeedStatusView): {
  serviceDeskId: string | null;
  engineeringProjectKey: string | null;
} {
  return {
    serviceDeskId: status.serviceDesks.length === 1 ? status.serviceDesks[0]!.id : null,
    engineeringProjectKey: status.engineeringProjects.length === 1 ? status.engineeringProjects[0]!.key : null,
  };
}

/** Splits an issue key into its project key and number; a value that is not a key sorts by its text. */
function splitIssueKey(key: string): { project: string; number: number } {
  const match = /^(.*)-(\d+)$/.exec(key);
  return match ? { project: match[1]!, number: Number(match[2]) } : { project: key, number: 0 };
}

/** Orders issue keys by project key, then by number (ITS-10 before ITS-6361). Display only: the ledger is not changed. */
function sortIssueKeys(keys: readonly string[]): string[] {
  return [...keys].sort((a, b) => {
    const left = splitIssueKey(a);
    const right = splitIssueKey(b);
    if (left.project !== right.project) return left.project < right.project ? -1 : 1;
    return left.number - right.number;
  });
}

function createdLinesFrom(status: SeedStatusView): string[] {
  const { bug, linked, unlinked, organizations } = status.created;
  const lines: string[] = [];
  if (bug) lines.push(`Bug: ${bug}`);
  if (status.bugPriority) lines.push(`Sample bug priority: ${status.bugPriority.name}`);
  if (linked.length > 0) lines.push(`Linked requests: ${sortIssueKeys(linked).join(', ')}`);
  if (unlinked.length > 0) lines.push(`Customer requests: ${sortIssueKeys(unlinked).join(', ')}`);
  if (organizations.length > 0) lines.push(`Organizations: ${organizations.join(', ')}`);
  if (status.observedSla) lines.push(formatObservedSla(status.observedSla));
  return lines;
}

export type NoticeAppearance = 'success' | 'warning' | 'error' | 'information';

export interface StepNotice {
  appearance: NoticeAppearance;
  /** States the outcome in words, so colour is never the only cue. */
  title: string;
  text: string;
}

export const NOTICE_TITLES = {
  success: 'Completed',
  warning: 'Completed with items to review',
  refused: 'Not completed',
  error: 'Something went wrong',
  working: 'Still working',
  /** The page cannot load demo data until something outside the app changes (AC-75, AC-81, AC-82). */
  blocked: 'Demo data cannot be loaded yet',
  /** The load finished, but the sample bug kept a priority above Low (AC-70). */
  priorityWarning: 'Sample bug priority is not Low',
} as const;

/** The step a user ran from the page. */
export type StepOperation = 'load' | 'remove';

/** AC-85: the one error when a step failed and the status read that followed failed too. */
export function stepAndStatusFailedText(operation: StepOperation): string {
  const verb = operation === 'load' ? 'Loading' : 'Removing';
  return `${verb} demo data failed and the page could not read its status. Select Try again, then run the step again.`;
}

export const STILL_WORKING_TEXT = 'Still working. Click the button again to continue.';

/**
 * The notice for a finished step. The appearance follows the step's `outcome` and the resolver's error envelope,
 * never the message text. A refusal is a warning titled neutrally: a load blocked part-way can already have created
 * items. Only a failed step (the error envelope) is an error.
 */
export function toStepNotice(result: AdminResult<SeedProgress>): StepNotice {
  if (!result.ok) {
    const text = result.code === 'invalid-input' ? CHOOSE_PROJECTS_TEXT : result.message;
    return { appearance: 'error', title: NOTICE_TITLES.error, text };
  }
  const { outcome, phase, message } = result.data;
  switch (outcome) {
    case 'success':
      return { appearance: 'success', title: NOTICE_TITLES.success, text: message };
    case 'warning':
      return { appearance: 'warning', title: NOTICE_TITLES.warning, text: message };
    case 'refused':
      // A refusal asks the administrator to fix the setup first, so it is amber like the blocked-status notice;
      // only a step that failed is red. This page has no issue keys, so the seeder's invalid-input text is replaced.
      return {
        appearance: 'warning',
        title: NOTICE_TITLES.refused,
        text: phase === 'invalid' ? CHOOSE_PROJECTS_TEXT : message,
      };
  }
}

export interface AdminNotices {
  step: StepNotice | null;
  statusError: string | null;
  blockedText: string | null;
  /** The AC-70 warning for a sample bug that is not Low; null when there is none or a step notice carries it. */
  priorityWarningText: string | null;
}

export interface AdminNoticeInput {
  step: StepNotice | null;
  statusError: string | null;
  blockedText: string | null;
  priorityWarningText?: string | null;
  /** The step that produced `step`, so a failed status read can say what failed. */
  operation?: StepOperation | null;
}

/**
 * Decides which notices the page shows. A failed status read replaces an error step notice, so one action leaves one
 * error (AC-85); that one error names the step that failed. A blocked text or a priority warning that the step notice
 * already carries is shown once (AC-70, AC-81, AC-82).
 */
export function selectNotices(input: AdminNoticeInput): AdminNotices {
  const replaced = input.statusError !== null && input.step?.appearance === 'error';
  const step = replaced ? null : input.step;
  const statusError =
    replaced && input.operation ? stepAndStatusFailedText(input.operation) : input.statusError;
  const carries = (text: string | null | undefined): boolean => text != null && step !== null && step.text.includes(text);
  const blockedText = step !== null && step.text === input.blockedText ? null : input.blockedText;
  const priorityWarningText = carries(input.priorityWarningText) ? null : (input.priorityWarningText ?? null);
  return { step, statusError, blockedText, priorityWarningText };
}

export function toAdminViewModel(input: AdminViewInput): AdminViewModel {
  const { status, busy } = input;
  if (status === null) {
    return {
      stateText: null,
      targetText: null,
      blockedText: null,
      selectionHint: null,
      showPickers: false,
      sendPicks: false,
      serviceOptions: [],
      engineeringOptions: [],
      selectedService: null,
      selectedEngineering: null,
      pickersEnabled: false,
      loadEnabled: false,
      removeEnabled: false,
      createdLines: [],
      priorityWarningText: null,
      foundNotDeletedText: null,
    };
  }

  const serviceOptions = status.serviceDesks.map((d) => ({ label: `${d.projectName} (${d.projectKey})`, value: d.id }));
  const engineeringOptions = status.engineeringProjects.map((p) => ({ label: `${p.name} (${p.key})`, value: p.key }));
  const selectedService = serviceOptions.find((o) => o.value === input.serviceDeskId) ?? null;
  const selectedEngineering = engineeringOptions.find((o) => o.value === input.engineeringProjectKey) ?? null;
  const hasSelection = selectedService !== null && selectedEngineering !== null;

  const { target } = status;
  const blocked = status.blockedReason !== undefined;
  const removing = status.state === 'removing';
  // Only the administrator who started a partial load can finish it; the server refuses anyone else.
  const otherAdminPartial = status.state === 'partial' && target !== undefined && status.startedByYou === false;
  const canLoad = !blocked && !removing && !otherAdminPartial;
  // A recorded load supplies its own projects, so no pick is required.
  const needsSelection = target === undefined;

  let selectionHint: string | null = null;
  if (otherAdminPartial) selectionHint = PARTIAL_HINT_OTHER_ADMIN;
  else if (status.state === 'partial' && target !== undefined && canLoad) selectionHint = PARTIAL_HINT_STARTER;
  else if (canLoad && needsSelection && !hasSelection) selectionHint = SELECTION_HINT;

  return {
    stateText: STATE_TEXT[status.state],
    targetText: target
      ? `Uses ${target.serviceProjectName} (${target.serviceProjectKey}) and ${target.engineeringProjectName} (${target.engineeringProjectKey}).`
      : null,
    blockedText: status.blockedReason ?? null,
    selectionHint,
    showPickers: target === undefined,
    sendPicks: target === undefined,
    serviceOptions,
    engineeringOptions,
    selectedService,
    selectedEngineering,
    pickersEnabled: !busy,
    loadEnabled: !busy && canLoad && (!needsSelection || hasSelection),
    removeEnabled: !busy && status.state !== 'none',
    createdLines: createdLinesFrom(status),
    priorityWarningText:
      status.bugPriority && !status.bugPriority.lowEquivalent ? seedPriorityWarning(status.bugPriority.name) : null,
    foundNotDeletedText:
      status.foundNotDeleted && status.foundNotDeleted.length > 0
        ? `Found, not deleted: ${status.foundNotDeleted.join(', ')}`
        : null,
  };
}

import type { SeedStatusView } from '../services/seeder/seeder';
import { SEED_ALREADY_PRESENT, SEED_REMOVING } from '../shared/messages';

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
  blockedText: string | null;
  selectionHint: string | null;
  serviceOptions: PickerOption[];
  engineeringOptions: PickerOption[];
  selectedService: PickerOption | null;
  selectedEngineering: PickerOption | null;
  pickersEnabled: boolean;
  loadEnabled: boolean;
  removeEnabled: boolean;
  createdLines: string[];
  foundNotDeletedText: string | null;
}

export const SELECTION_HINT = 'Choose a service project and an engineering project.';

const STATE_TEXT: Record<SeedStatusView['state'], string> = {
  none: 'No demo data is loaded.',
  partial: 'Demo data is partly loaded. Load again to finish it, or remove it.',
  loaded: SEED_ALREADY_PRESENT,
  removing: SEED_REMOVING,
};

export function formatObservedSla(sla: NonNullable<SeedStatusView['observedSla']>): string {
  return (
    `Observed SLA states: ${sla.breached} breached, ${sla.nearBreach} near breach, ` +
    `${sla.onTrack} on track, ${sla.paused} paused, ${sla.noSla} no SLA`
  );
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

function createdLinesFrom(status: SeedStatusView): string[] {
  const { bug, linked, unlinked, organizations } = status.created;
  const lines: string[] = [];
  if (bug) lines.push(`Bug: ${bug}`);
  if (linked.length > 0) lines.push(`Linked requests: ${linked.join(', ')}`);
  if (unlinked.length > 0) lines.push(`Unlinked requests: ${unlinked.join(', ')}`);
  if (organizations.length > 0) lines.push(`Organizations: ${organizations.join(', ')}`);
  if (status.observedSla) lines.push(formatObservedSla(status.observedSla));
  return lines;
}

export function toAdminViewModel(input: AdminViewInput): AdminViewModel {
  const { status, busy } = input;
  if (status === null) {
    return {
      stateText: null,
      blockedText: null,
      selectionHint: null,
      serviceOptions: [],
      engineeringOptions: [],
      selectedService: null,
      selectedEngineering: null,
      pickersEnabled: false,
      loadEnabled: false,
      removeEnabled: false,
      createdLines: [],
      foundNotDeletedText: null,
    };
  }

  const serviceOptions = status.serviceDesks.map((d) => ({ label: `${d.projectName} (${d.projectKey})`, value: d.id }));
  const engineeringOptions = status.engineeringProjects.map((p) => ({ label: `${p.name} (${p.key})`, value: p.key }));
  const selectedService = serviceOptions.find((o) => o.value === input.serviceDeskId) ?? null;
  const selectedEngineering = engineeringOptions.find((o) => o.value === input.engineeringProjectKey) ?? null;
  const hasSelection = selectedService !== null && selectedEngineering !== null;

  const blocked = status.blockedReason !== undefined;
  const removing = status.state === 'removing';
  const canLoad = !blocked && !removing;

  return {
    stateText: STATE_TEXT[status.state],
    blockedText: status.blockedReason ?? null,
    selectionHint: canLoad && !hasSelection ? SELECTION_HINT : null,
    serviceOptions,
    engineeringOptions,
    selectedService,
    selectedEngineering,
    pickersEnabled: !busy,
    loadEnabled: !busy && canLoad && hasSelection,
    removeEnabled: !busy && status.state !== 'none',
    createdLines: createdLinesFrom(status),
    foundNotDeletedText:
      status.foundNotDeleted && status.foundNotDeleted.length > 0
        ? `Found, not deleted: ${status.foundNotDeleted.join(', ')}`
        : null,
  };
}

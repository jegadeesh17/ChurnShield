export type StatusCategory = 'new' | 'indeterminate' | 'done';
export type ImpactLevel = 'None' | 'Low' | 'Medium' | 'High' | 'Critical';

export type SlaSnapshot =
  | { kind: 'none' } // no SLA metric has an ongoing cycle
  | { kind: 'paused' } // every ongoing cycle is paused, none breached
  | { kind: 'breached' } // an ongoing cycle reports breached
  | { kind: 'running'; breachAtMs: number }; // earliest breach time of non-paused ongoing cycles

export interface Organization {
  id: string;
  name: string;
}

export interface ImpactRequest {
  key: string;
  statusCategory: StatusCategory;
  sla: SlaSnapshot;
  organizations: readonly Organization[];
}

export interface ImpactInput {
  evaluatedAtMs: number;
  bugPriorityName: string | null;
  bugPriorityId: string | null;
  requests: readonly ImpactRequest[];
}

export type SlaLabel = 'breached' | 'near breach' | 'on track' | 'paused' | 'no SLA';

export interface ImpactRow {
  key: string;
  slaLabel: SlaLabel;
  remainingMs: number | null;
  organizationNames: string[];
}

export interface ImpactResult {
  openCount: number;
  resolvedCount: number;
  breachedCount: number;
  nearBreachCount: number;
  pausedCount: number;
  noSlaCount: number;
  rows: ImpactRow[];
  organizations: { name: string; requestCount: number }[]; // sorted by name, then id
  distinctOrganizationCount: number;
  noOrganizationCount: number;
  nearestBreach: { requestKey: string; remainingMs: number } | null;
  score: number;
  level: ImpactLevel;
  priorityRecognised: boolean;
  impliedLevel: ImpactLevel | null;
  mismatch: boolean;
}

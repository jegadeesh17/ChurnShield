import type { Organization, SlaSnapshot, StatusCategory } from './types';

export {
  NotVisibleError,
  TransientApiError,
  ApiError,
  MarkersRejectedError,
  isNeedsAuthentication,
  rethrowIfNeedsAuthentication,
} from './errors';

export interface BugView {
  key: string;
  summary: string;
  priorityName: string | null;
  priorityId: string | null;
  projectType: string;
  linkedIssueKeys: string[]; // every link type, both directions
}

export interface RequestView {
  key: string;
  projectKey: string;
  isServiceRequest: boolean;
  statusCategory: StatusCategory;
  organizations: Organization[];
  reporterDisplayName: string | null; // for redaction only; never returned or logged
}

export interface ServiceDesk {
  id: string;
  projectKey: string;
  projectName: string;
}

export interface RequestSearch {
  projectKeys: string[];
  createdWithinDays: number;
  terms: string[];
  notLinkedTo: string;
  limit: number; // empty terms = most recent first
}

export interface CandidateView {
  key: string;
  summary: string;
  descriptionText: string;
  created: string;
  statusName: string;
  reporterDisplayName: string | null; // for redaction only; never returned or logged
  organizationNames: string[]; // for redaction only; never returned or logged
}

export interface DraftFields {
  summary: string;
  statusName: string;
  statusCategory: StatusCategory;
  resolutionName: string | null;
  fixVersions: { name: string; releaseDate: string | null }[];
  updated: string;
}

/** The only write is createRelatesLink: no method can edit a field such as priority. */
export interface JiraJsmPort {
  getJsmStatus(): Promise<'available' | 'missing'>;
  getBug(key: string): Promise<BugView>;
  getRequests(keys: readonly string[]): Promise<RequestView[]>; // omits keys the user cannot view
  getSla(requestKey: string): Promise<SlaSnapshot>;
  listServiceDesks(): Promise<ServiceDesk[]>;
  searchRequests(q: RequestSearch): Promise<CandidateView[]>; // open requests only
  getDraftFields(bugKey: string): Promise<DraftFields>;
  createRelatesLink(bugKey: string, requestKey: string): Promise<void>;
}

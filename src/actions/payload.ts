import { isIssueKey } from '../domain/text';

export interface ActionInput {
  bugKey?: string;
  searchTerms?: string;
  requestKeys?: string;
}

interface ActionPayload {
  bugKey?: unknown;
  searchTerms?: unknown;
  requestKeys?: unknown;
  inputs?: Record<string, unknown>;
  context?: { jira?: { issueKey?: unknown } };
}

const asObject = (value: unknown): ActionPayload =>
  value !== null && typeof value === 'object' ? (value as ActionPayload) : {};

const nonEmptyString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;

/**
 * Rovo passes action inputs at the top level or under `inputs`. Values are
 * untrusted model output: only strings are accepted and `bugKey` must be an issue key.
 * The context issue key is used only when no bug key was given at all.
 */
export function readActionInput(payload: unknown): ActionInput {
  const p = asObject(payload);
  const inputs = p.inputs !== null && typeof p.inputs === 'object' ? p.inputs : {};
  const read = (name: 'bugKey' | 'searchTerms' | 'requestKeys'): string | undefined =>
    nonEmptyString(p[name] ?? inputs[name]);
  const out: ActionInput = {};
  const bugKey = read('bugKey') ?? nonEmptyString(p.context?.jira?.issueKey);
  if (bugKey !== undefined && isIssueKey(bugKey)) out.bugKey = bugKey;
  const searchTerms = read('searchTerms');
  if (searchTerms !== undefined) out.searchTerms = searchTerms;
  const requestKeys = read('requestKeys');
  if (requestKeys !== undefined) out.requestKeys = requestKeys;
  return out;
}

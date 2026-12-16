import { isIssueKey, redact } from '../domain/text';
import { ApiError, NotVisibleError, TransientApiError, rethrowIfNeedsAuthentication, type JiraJsmPort } from '../ports/jira-jsm';
import type { StatusCategory } from '../ports/types';
import { logEvent, type ErrorCode } from '../shared/log';
import { messageFor } from '../shared/messages';
import { capLinkedKeys } from './impact-service';

export interface DraftContext {
  summary: string;
  status: string;
  statusCategory: StatusCategory;
  resolution: string | null;
  fixVersions: { name: string; releaseDate: string | null }[];
  updated: string;
}

const fail = (code: ErrorCode): { error: string } => ({ error: messageFor(code) });

function errorFor(bugKey: string, err: unknown): { error: string } {
  let code: ErrorCode = 'unexpected';
  let status: number | undefined;
  if (err instanceof NotVisibleError) code = 'not-visible';
  else if (err instanceof TransientApiError) code = 'transient';
  else if (err instanceof ApiError) {
    code = 'api-error';
    status = err.status;
  }
  if (code !== 'not-visible') logEvent('action.error', { code, status, issueKey: bugKey });
  return fail(code);
}

export function createDraftContextService(d: { port: JiraJsmPort }): {
  get(input: { bugKey: string }): Promise<DraftContext | { error: string }>;
} {
  const { port } = d;

  async function get(input: { bugKey: string }): Promise<DraftContext | { error: string }> {
    const bugKey = typeof input?.bugKey === 'string' ? input.bugKey.trim() : '';
    if (!isIssueKey(bugKey)) return fail('invalid-input');
    try {
      if ((await port.getJsmStatus()) === 'missing') return fail('jsm-missing');
      const bug = await port.getBug(bugKey);
      if (bug.projectType === 'service_desk') return fail('not-engineering');
      const fields = await port.getDraftFields(bugKey);
      // Linked requests are read only to collect names to redact. Nothing else from them is kept.
      const { keys: linkedKeys } = capLinkedKeys(bug.linkedIssueKeys);
      const views = linkedKeys.length > 0 ? await port.getRequests(linkedKeys) : [];
      const names: string[] = [];
      for (const view of views) {
        if (view.reporterDisplayName) names.push(view.reporterDisplayName);
        for (const org of view.organizations) names.push(org.name);
      }
      // Copy by name, never by spread, so no extra field can ever reach the agent.
      return {
        summary: redact(fields.summary, names),
        status: redact(fields.statusName, names),
        statusCategory: fields.statusCategory,
        resolution: fields.resolutionName === null ? null : redact(fields.resolutionName, names),
        fixVersions: fields.fixVersions.map((v) => ({
          name: redact(v.name, names),
          releaseDate: v.releaseDate,
        })),
        updated: fields.updated,
      };
    } catch (err) {
      rethrowIfNeedsAuthentication(err);
      return errorFor(bugKey, err);
    }
  }

  return { get };
}

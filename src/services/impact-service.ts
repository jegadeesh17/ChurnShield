import { computeImpact, type ImpactRequest, type ImpactResult } from '../domain/impact';
import { MAX_LINKED_REQUESTS, SLA_CONCURRENCY } from '../config';
import { ApiError, NotVisibleError, TransientApiError, rethrowIfNeedsAuthentication, type JiraJsmPort } from '../ports/jira-jsm';
import type { SlaSnapshot } from '../ports/types';
import { mapWithConcurrency } from '../shared/concurrency';
import { logEvent, type ErrorCode } from '../shared/log';
import { messageFor } from '../shared/messages';

export type PanelResult =
  | { state: 'jsm-missing' }
  | { state: 'not-engineering' }
  | { state: 'not-visible' }
  | { state: 'error'; retryable: true; message: string }
  | {
      state: 'ok';
      bugKey: string;
      priorityName: string | null;
      impact: ImpactResult;
      evaluatedAt: string;
      truncated: boolean;
    };

function keyOrder(a: string, b: string): number {
  const pa = /^(.*)-(\d+)$/.exec(a);
  const pb = /^(.*)-(\d+)$/.exec(b);
  if (pa && pb) {
    if (pa[1] !== pb[1]) return pa[1] < pb[1] ? -1 : 1;
    return Number(pa[2]) - Number(pb[2]);
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

function errorState(bugKey: string, err: unknown): PanelResult {
  let code: ErrorCode = 'unexpected';
  let status: number | undefined;
  if (err instanceof TransientApiError) code = 'transient';
  else if (err instanceof ApiError) {
    code = 'api-error';
    status = err.status;
  }
  logEvent('panel.error', { code, status, issueKey: bugKey });
  return { state: 'error', retryable: true, message: messageFor('transient') };
}

export function createImpactService(d: { port: JiraJsmPort; clock: () => number }): {
  getPanel(bugKey: string): Promise<PanelResult>;
  /** Seeder only: the impact of the given requests with no bug, so no guards and no priority comparison. Errors are not mapped. */
  observeRequests(requestKeys: readonly string[]): Promise<ImpactResult>;
} {
  const { port, clock } = d;

  /** Reads the requests the user can view, sorted and capped, and their SLAs. A request whose SLA is not viewable is dropped. */
  async function evaluate(linkedKeys: readonly string[]): Promise<{ requests: ImpactRequest[]; truncated: boolean }> {
    const visible = (await port.getRequests(linkedKeys))
      .filter((r) => r.isServiceRequest)
      .sort((a, b) => keyOrder(a.key, b.key));
    const truncated = visible.length > MAX_LINKED_REQUESTS;
    const evaluated = visible.slice(0, MAX_LINKED_REQUESTS);

    const slas = await mapWithConcurrency(evaluated, SLA_CONCURRENCY, async (r): Promise<SlaSnapshot | null> => {
      if (r.statusCategory === 'done') return { kind: 'none' };
      try {
        return await port.getSla(r.key);
      } catch (err) {
        if (err instanceof NotVisibleError) return null; // not viewable: excluded everywhere (AC-11)
        throw err;
      }
    });

    const requests: ImpactRequest[] = [];
    evaluated.forEach((r, i) => {
      const sla = slas[i];
      if (sla === null) return;
      requests.push({ key: r.key, statusCategory: r.statusCategory, sla, organizations: r.organizations });
    });
    return { requests, truncated };
  }

  async function observeRequests(requestKeys: readonly string[]): Promise<ImpactResult> {
    const { requests } = requestKeys.length === 0 ? { requests: [] } : await evaluate(requestKeys);
    return computeImpact({ evaluatedAtMs: clock(), bugPriorityName: null, bugPriorityId: null, requests });
  }

  async function getPanel(bugKey: string): Promise<PanelResult> {
    try {
      if ((await port.getJsmStatus()) === 'missing') return { state: 'jsm-missing' };

      let bug;
      try {
        bug = await port.getBug(bugKey);
      } catch (err) {
        if (err instanceof NotVisibleError) return { state: 'not-visible' };
        throw err;
      }
      if (bug.projectType === 'service_desk') return { state: 'not-engineering' };

      const { requests, truncated } = await evaluate(bug.linkedIssueKeys);

      const evaluatedAtMs = clock();
      const impact = computeImpact({ evaluatedAtMs, bugPriorityName: bug.priorityName, bugPriorityId: bug.priorityId, requests });
      return {
        state: 'ok',
        bugKey,
        priorityName: bug.priorityName,
        impact,
        evaluatedAt: new Date(evaluatedAtMs).toISOString(),
        truncated,
      };
    } catch (err) {
      rethrowIfNeedsAuthentication(err);
      return errorState(bugKey, err);
    }
  }

  return { getPanel, observeRequests };
}

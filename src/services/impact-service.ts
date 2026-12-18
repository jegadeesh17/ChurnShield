import { computeImpact, type ImpactRequest, type ImpactResult } from '../domain/impact';
import { MAX_LINKED_KEYS, MAX_LINKED_REQUESTS, SLA_CONCURRENCY } from '../config';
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

/** Orders issue keys by project key, then by issue number (ABC-2 before ABC-10). */
export function keyOrder(a: string, b: string): number {
  const pa = /^(.*)-(\d+)$/.exec(a);
  const pb = /^(.*)-(\d+)$/.exec(b);
  if (pa && pb) {
    if (pa[1] !== pb[1]) return pa[1] < pb[1] ? -1 : 1;
    return Number(pa[2]) - Number(pb[2]);
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The first MAX_LINKED_KEYS distinct keys in key order, and whether any were left out. */
export function capLinkedKeys(keys: readonly string[]): { keys: string[]; truncated: boolean } {
  const sorted = [...new Set(keys)].sort(keyOrder);
  return { keys: sorted.slice(0, MAX_LINKED_KEYS), truncated: sorted.length > MAX_LINKED_KEYS };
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

  /** Reads the requests the user can view among the first linked keys, sorted and capped, and their SLAs. A request whose SLA is not viewable stays, with an unavailable SLA (ADR-0027). */
  async function evaluate(linkedKeys: readonly string[]): Promise<{ requests: ImpactRequest[]; truncated: boolean }> {
    const capped = capLinkedKeys(linkedKeys);
    const visible = (await port.getRequests(capped.keys))
      .filter((r) => r.isServiceRequest)
      .sort((a, b) => keyOrder(a.key, b.key));
    const truncated = capped.truncated || visible.length > MAX_LINKED_REQUESTS;
    const evaluated = visible.slice(0, MAX_LINKED_REQUESTS);

    const slas = await mapWithConcurrency(evaluated, SLA_CONCURRENCY, async (r): Promise<SlaSnapshot> => {
      if (r.statusCategory === 'done') return { kind: 'none' };
      try {
        return await port.getSla(r.key);
      } catch (err) {
        if (err instanceof NotVisibleError) return { kind: 'unavailable' }; // the request is viewable, only its SLA is not
        throw err;
      }
    });

    const requests: ImpactRequest[] = evaluated.map((r, i) => ({
      key: r.key,
      statusCategory: r.statusCategory,
      sla: slas[i]!,
      organizations: r.organizations,
    }));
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

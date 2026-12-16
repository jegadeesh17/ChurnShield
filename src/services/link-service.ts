import { MAX_LINK_KEYS } from '../config';
import { isIssueKey, parseIssueKeyList } from '../domain/text';
import {
  ApiError,
  NotVisibleError,
  TransientApiError,
  rethrowIfNeedsAuthentication,
  type JiraJsmPort,
  type RequestView,
} from '../ports/jira-jsm';
import { logEvent, type ErrorCode } from '../shared/log';
import { linkResultMessage, messageFor } from '../shared/messages';

export type RejectReason =
  | 'invalid-key'
  | 'duplicate-in-input'
  | 'over-limit'
  | 'is-the-bug'
  | 'not-found-or-not-visible'
  | 'not-a-service-request'
  | 'resolved'
  | 'already-linked';

export interface LinkOutput {
  status: 'ok' | 'jsm-missing' | 'not-visible' | 'invalid-input' | 'error';
  message: string;
  linked: string[];
  rejected: { key: string; reason: RejectReason }[];
  /** Requests that moved to another key, by the key the user gave and the key now in use. */
  moved: { from: string; to: string }[];
}

const fail = (status: LinkOutput['status'], code: ErrorCode, linked: string[] = []): LinkOutput => ({
  status,
  message: messageFor(code),
  linked,
  rejected: [],
  moved: [],
});

function codeFor(err: unknown): { code: ErrorCode; status?: number } {
  if (err instanceof TransientApiError) return { code: 'transient' };
  if (err instanceof ApiError) return { code: 'api-error', status: err.status };
  return { code: 'unexpected' };
}

export function createLinkService(d: { port: JiraJsmPort }): {
  link(input: { bugKey: string; requestKeys: string }): Promise<LinkOutput>;
} {
  const { port } = d;

  async function link(input: { bugKey: string; requestKeys: string }): Promise<LinkOutput> {
    const bugKey = typeof input?.bugKey === 'string' ? input.bugKey.trim() : '';
    if (!isIssueKey(bugKey)) return fail('invalid-input', 'invalid-input');
    const parsed = parseIssueKeyList(typeof input.requestKeys === 'string' ? input.requestKeys : '', MAX_LINK_KEYS);
    if (parsed.keys.length + parsed.invalid.length + parsed.duplicates.length + parsed.overLimit.length === 0) {
      return fail('invalid-input', 'invalid-input');
    }

    const rejected: LinkOutput['rejected'] = [
      ...parsed.invalid.map((key) => ({ key, reason: 'invalid-key' as const })),
      ...parsed.duplicates.map((key) => ({ key, reason: 'duplicate-in-input' as const })),
      ...parsed.overLimit.map((key) => ({ key, reason: 'over-limit' as const })),
    ];
    const linked: string[] = [];
    const moved: LinkOutput['moved'] = [];
    let writeFailure: { code: ErrorCode; status?: number } | undefined;

    try {
      if ((await port.getJsmStatus()) === 'missing') return fail('jsm-missing', 'jsm-missing');
      let bug;
      try {
        bug = await port.getBug(bugKey);
      } catch (err) {
        if (err instanceof NotVisibleError) return fail('not-visible', 'not-visible');
        throw err;
      }
      if (bug.projectType === 'service_desk') return fail('invalid-input', 'not-engineering');

      // Every key is re-validated now, as the user, whatever the model or an earlier turn said.
      const alreadyLinked = new Set(bug.linkedIssueKeys);
      const candidates = parsed.keys.filter((key) => {
        if (key === bugKey) {
          rejected.push({ key, reason: 'is-the-bug' });
          return false;
        }
        return true;
      });
      const views = new Map<string, RequestView>();
      if (candidates.length > 0) {
        for (const view of await port.getRequests(candidates)) views.set(view.key, view);
      }
      // `from` is the key the user gave; `to` is the key the request has now. They differ for a moved request.
      const accepted: { from: string; to: string }[] = [];
      const seen = new Set<string>();
      for (const from of candidates) {
        let view = views.get(from);
        if (!view) {
          // Bulk fetch returns a moved request under its new key, so a missing key is read alone to tell
          // a move from a deleted or invisible request.
          const alone = await port.getRequests([from]);
          const only = alone.length === 1 ? alone[0] : undefined;
          if (only && only.key !== from) {
            view = only;
            moved.push({ from, to: only.key });
          } else {
            view = only;
          }
        }
        const to = view?.key ?? from;
        if (!view) rejected.push({ key: from, reason: 'not-found-or-not-visible' });
        else if (to === bugKey) rejected.push({ key: from, reason: 'is-the-bug' });
        else if (!view.isServiceRequest) rejected.push({ key: from, reason: 'not-a-service-request' });
        else if (view.statusCategory === 'done') rejected.push({ key: from, reason: 'resolved' });
        else if (alreadyLinked.has(to)) rejected.push({ key: from, reason: 'already-linked' });
        else if (seen.has(to)) rejected.push({ key: from, reason: 'duplicate-in-input' });
        else {
          seen.add(to);
          accepted.push({ from, to });
        }
      }

      // Sequential writes. One key failing never stops the others.
      for (const { from, to } of accepted) {
        try {
          await port.createRelatesLink(bugKey, to);
          linked.push(to);
        } catch (err) {
          rethrowIfNeedsAuthentication(err);
          if (err instanceof NotVisibleError) {
            rejected.push({ key: from, reason: 'not-found-or-not-visible' });
          } else {
            writeFailure ??= codeFor(err);
            logEvent('action.error', { ...writeFailure, issueKey: bugKey });
          }
        }
      }
    } catch (err) {
      rethrowIfNeedsAuthentication(err);
      const { code, status } = codeFor(err);
      logEvent('action.error', { code, status, issueKey: bugKey });
      return fail('error', code, linked);
    }

    if (writeFailure) return { status: 'error', message: messageFor(writeFailure.code), linked, rejected, moved };
    return { status: 'ok', message: linkResultMessage(linked.length, rejected.length, moved), linked, rejected, moved };
  }

  return { link };
}

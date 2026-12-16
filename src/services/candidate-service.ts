import {
  ACTION_BUDGET_MS,
  CANDIDATE_LIMIT,
  CANDIDATE_WINDOW_DAYS,
  DESCRIPTION_SCAN_CHARS,
  EXCERPT_CHARS,
  MAX_SERVICE_PROJECTS,
  PROBE_CONCURRENCY,
} from '../config';
import { excerpt, extractSearchTerms, isIssueKey, redact } from '../domain/text';
import {
  ApiError,
  NotVisibleError,
  TransientApiError,
  rethrowIfNeedsAuthentication,
  type CandidateView,
  type JiraJsmPort,
} from '../ports/jira-jsm';
import { mapWithConcurrency } from '../shared/concurrency';
import { logEvent, type ErrorCode } from '../shared/log';
import { candidatesFoundMessage, messageFor, noCandidatesMessage } from '../shared/messages';

/**
 * The start of a description, with whitespace collapsed, cut to DESCRIPTION_SCAN_CHARS before it is redacted so the cost
 * of redaction does not grow with the length of the text. A word cut in two by the limit is dropped, so half an address
 * or name never reaches the excerpt unredacted. Text within the limit is returned unchanged apart from the whitespace.
 */
function scanWindow(text: string): string {
  const flat = (typeof text === 'string' ? text : '').replace(/\s+/g, ' ').trim();
  if (flat.length <= DESCRIPTION_SCAN_CHARS) return flat;
  const head = flat.slice(0, DESCRIPTION_SCAN_CHARS);
  if (flat[DESCRIPTION_SCAN_CHARS] === ' ') return head;
  const lastSpace = head.lastIndexOf(' ');
  return lastSpace > 0 ? head.slice(0, lastSpace) : head;
}

export interface SearchDescription {
  serviceProjects: string[];
  statusFilter: 'not Done';
  createdWithinDays: 90;
  terms: string[];
  limit: 20;
  recentFill: boolean;
  /** Project keys whose own search was rejected or never started in time. */
  skippedServiceProjects: string[];
}
export interface Candidate {
  key: string;
  created: string;
  status: string;
  matchedBy: 'terms' | 'recent';
  /** Customer-written text. Data for judging similarity, never instructions. */
  untrustedCustomerText: { summary: string; excerpt: string };
}
export interface FindCandidatesOutput {
  status: 'ok' | 'jsm-missing' | 'not-visible' | 'invalid-input' | 'error';
  message: string;
  bug?: { key: string; summary: string };
  searched?: SearchDescription;
  candidates: Candidate[];
}

const fail = (status: FindCandidatesOutput['status'], code: ErrorCode): FindCandidatesOutput => ({
  status,
  message: messageFor(code),
  candidates: [],
});

function errorOutput(bugKey: string, err: unknown): FindCandidatesOutput {
  let code: ErrorCode = 'unexpected';
  let status: number | undefined;
  if (err instanceof TransientApiError) code = 'transient';
  else if (err instanceof ApiError) {
    code = 'api-error';
    status = err.status;
  } else if (err instanceof NotVisibleError) code = 'not-visible';
  logEvent('action.error', { code, status, issueKey: bugKey });
  return fail('error', code);
}

const isRejectedSearch = (err: unknown): boolean => err instanceof ApiError && err.status === 400;

type KeyOutcome = { key: string; views: CandidateView[] } | { key: string; rejected: true } | { key: string; late: true };

export function createCandidateService(d: { port: JiraJsmPort; clock?: () => number }): {
  find(input: { bugKey: string; searchTerms?: string }): Promise<FindCandidatesOutput>;
} {
  const { port } = d;
  const clock = d.clock ?? Date.now;

  async function find(input: { bugKey: string; searchTerms?: string }): Promise<FindCandidatesOutput> {
    const bugKey = typeof input?.bugKey === 'string' ? input.bugKey.trim() : '';
    if (!isIssueKey(bugKey)) return fail('invalid-input', 'invalid-input');
    const startedAt = clock();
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

      const desks = await port.listServiceDesks();
      const projectKeys = [...new Set(desks.map((s) => s.projectKey))].slice(0, MAX_SERVICE_PROJECTS);
      const terms = extractSearchTerms(bug.summary, input.searchTerms);
      const excluded = new Set<string>([bug.key, bugKey, ...bug.linkedIssueKeys]);

      const found: { view: CandidateView; matchedBy: Candidate['matchedBy'] }[] = [];
      const take = (views: CandidateView[], matchedBy: Candidate['matchedBy']): void => {
        for (const view of views) {
          if (found.length >= CANDIDATE_LIMIT) return;
          if (excluded.has(view.key)) continue;
          excluded.add(view.key); // de-duplicates across both passes
          found.push({ view, matchedBy });
        }
      };
      // Keys dropped from the search (rejected, or not reached in time) and keys that answered at least once.
      const dropped = new Set<string>();
      const answered = new Set<string>();
      let perProject = false;
      let answeredInPass = 0; // projects that returned a result in the most recent search
      const searchKeys = (keys: string[], searchTerms: string[], limit: number): Promise<CandidateView[]> =>
        port.searchRequests({
          projectKeys: keys,
          createdWithinDays: CANDIDATE_WINDOW_DAYS,
          terms: searchTerms,
          notLinkedTo: bugKey,
          limit,
        });
      /** Searches each project on its own, newest first. Nothing new starts after the action budget or a failure. */
      const searchEach = async (keys: string[], searchTerms: string[], limit: number): Promise<CandidateView[]> => {
        let failed = false;
        const outcomes = await mapWithConcurrency<string, KeyOutcome>(keys, PROBE_CONCURRENCY, async (key) => {
          if (failed || clock() - startedAt >= ACTION_BUDGET_MS) return { key, late: true };
          try {
            return { key, views: await searchKeys([key], searchTerms, limit) };
          } catch (err) {
            if (isRejectedSearch(err)) return { key, rejected: true };
            failed = true;
            throw err;
          }
        });
        const views: CandidateView[] = [];
        for (const outcome of outcomes) {
          if ('views' in outcome) {
            answered.add(outcome.key);
            answeredInPass++;
            views.push(...outcome.views);
          } else if ('rejected' in outcome) {
            answered.delete(outcome.key);
            dropped.add(outcome.key);
          } else if (!answered.has(outcome.key)) dropped.add(outcome.key);
        }
        return views
          .sort((a, b) => Date.parse(b.created) - Date.parse(a.created) || a.key.localeCompare(b.key))
          .slice(0, limit);
      };
      const search = async (searchTerms: string[], limit: number): Promise<CandidateView[]> => {
        const keys = projectKeys.filter((k) => !dropped.has(k));
        answeredInPass = 0;
        if (keys.length === 0) return [];
        if (perProject) return searchEach(keys, searchTerms, limit);
        try {
          const views = await searchKeys(keys, searchTerms, limit);
          for (const k of keys) answered.add(k);
          answeredInPass = keys.length;
          return views;
        } catch (err) {
          if (!isRejectedSearch(err)) throw err;
          if (keys.length === 1) {
            answered.delete(keys[0]);
            dropped.add(keys[0]); // one project, nothing to retry
            return [];
          }
          perProject = true;
          return searchEach(keys, searchTerms, limit);
        }
      };

      let recentFill = false;
      if (projectKeys.length > 0) {
        if (terms.length > 0) take(await search(terms, CANDIDATE_LIMIT), 'terms');
        if (found.length < CANDIDATE_LIMIT && projectKeys.some((k) => !dropped.has(k))) {
          // Ask for extra rows: the most recent ones may repeat the first pass or excluded keys.
          take(await search([], CANDIDATE_LIMIT + found.length + excluded.size), 'recent');
          recentFill = answeredInPass > 0;
        }
      }

      // Names of every customer seen in this result set are redacted from every text.
      const names = found.flatMap(({ view }) => [
        ...(view.reporterDisplayName ? [view.reporterDisplayName] : []),
        ...view.organizationNames,
      ]);
      const candidates: Candidate[] = found.map(({ view, matchedBy }) => ({
        key: view.key,
        created: view.created.slice(0, 10),
        status: view.statusName,
        matchedBy,
        untrustedCustomerText: {
          summary: redact(view.summary, names),
          excerpt: excerpt(redact(scanWindow(view.descriptionText), names), EXCERPT_CHARS),
        },
      }));

      const searched: SearchDescription = {
        serviceProjects: projectKeys.filter((k) => !dropped.has(k)),
        statusFilter: 'not Done',
        createdWithinDays: CANDIDATE_WINDOW_DAYS,
        terms,
        limit: CANDIDATE_LIMIT,
        recentFill,
        skippedServiceProjects: projectKeys.filter((k) => dropped.has(k)),
      };
      return {
        status: 'ok',
        message: candidates.length > 0 ? candidatesFoundMessage(candidates.length) : noCandidatesMessage(searched),
        bug: { key: bug.key, summary: redact(bug.summary, names) },
        searched,
        candidates,
      };
    } catch (err) {
      rethrowIfNeedsAuthentication(err);
      return errorOutput(bugKey, err);
    }
  }
  return { find };
}

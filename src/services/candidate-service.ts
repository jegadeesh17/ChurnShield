import { CANDIDATE_LIMIT, CANDIDATE_WINDOW_DAYS, EXCERPT_CHARS, MAX_SERVICE_PROJECTS } from '../config';
import { excerpt, extractSearchTerms, isIssueKey, redact } from '../domain/text';
import {
  ApiError,
  NotVisibleError,
  TransientApiError,
  rethrowIfNeedsAuthentication,
  type CandidateView,
  type JiraJsmPort,
} from '../ports/jira-jsm';
import { logEvent, type ErrorCode } from '../shared/log';
import { candidatesFoundMessage, messageFor, noCandidatesMessage } from '../shared/messages';

export interface SearchDescription {
  serviceProjects: string[];
  statusFilter: 'not Done';
  createdWithinDays: 90;
  terms: string[];
  limit: 20;
  recentFill: boolean;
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

export function createCandidateService(d: { port: JiraJsmPort }): {
  find(input: { bugKey: string; searchTerms?: string }): Promise<FindCandidatesOutput>;
} {
  const { port } = d;

  async function find(input: { bugKey: string; searchTerms?: string }): Promise<FindCandidatesOutput> {
    const bugKey = typeof input?.bugKey === 'string' ? input.bugKey.trim() : '';
    if (!isIssueKey(bugKey)) return fail('invalid-input', 'invalid-input');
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
      const search = (searchTerms: string[], limit: number): Promise<CandidateView[]> =>
        port.searchRequests({
          projectKeys,
          createdWithinDays: CANDIDATE_WINDOW_DAYS,
          terms: searchTerms,
          notLinkedTo: bugKey,
          limit,
        });

      let recentFill = false;
      if (projectKeys.length > 0) {
        if (terms.length > 0) take(await search(terms, CANDIDATE_LIMIT), 'terms');
        if (found.length < CANDIDATE_LIMIT) {
          recentFill = true;
          // Ask for extra rows: the most recent ones may repeat the first pass or excluded keys.
          take(await search([], CANDIDATE_LIMIT + found.length + excluded.size), 'recent');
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
          excerpt: excerpt(redact(view.descriptionText, names), EXCERPT_CHARS),
        },
      }));

      const searched: SearchDescription = {
        serviceProjects: projectKeys,
        statusFilter: 'not Done',
        createdWithinDays: CANDIDATE_WINDOW_DAYS,
        terms,
        limit: CANDIDATE_LIMIT,
        recentFill,
      };
      return {
        status: 'ok',
        message: candidates.length > 0 ? candidatesFoundMessage(candidates.length) : noCandidatesMessage(searched),
        bug: { key: bug.key, summary: bug.summary },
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

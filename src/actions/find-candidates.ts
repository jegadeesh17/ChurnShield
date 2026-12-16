import { LiveJiraJsm } from '../adapters/live/jira-jsm-live';
import { rethrowIfNeedsAuthentication, type JiraJsmPort } from '../ports/jira-jsm';
import { createCandidateService, type FindCandidatesOutput } from '../services/candidate-service';
import { logEvent } from '../shared/log';
import { messageFor } from '../shared/messages';
import { ForgeKvsStore } from '../storage/kv';
import { readActionInput } from './payload';

export interface FindCandidatesDeps {
  createPort(): JiraJsmPort;
}

const liveDeps: FindCandidatesDeps = {
  createPort: () => new LiveJiraJsm({ store: new ForgeKvsStore(), clock: () => Date.now() }),
};

/** Every failure becomes a fixed message and one log line without free text; only the platform consent error passes through (ADR-0024). */
export async function runFindCandidates(payload: unknown, deps: FindCandidatesDeps): Promise<FindCandidatesOutput> {
  try {
    const input = readActionInput(payload);
    if (input.bugKey === undefined) {
      return { status: 'invalid-input', message: messageFor('invalid-input'), candidates: [] };
    }
    const service = createCandidateService({ port: deps.createPort() });
    return await service.find({ bugKey: input.bugKey, searchTerms: input.searchTerms });
  } catch (err) {
    rethrowIfNeedsAuthentication(err);
    logEvent('action.error', { code: 'unexpected' });
    return { status: 'error', message: messageFor('unexpected'), candidates: [] };
  }
}

/** Rovo entry point. Forge passes (payload, context); the context is not used. */
export function findCandidates(payload: unknown): Promise<FindCandidatesOutput> {
  return runFindCandidates(payload, liveDeps);
}

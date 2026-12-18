import { LiveJiraJsm } from '../adapters/live/jira-jsm-live';
import { rethrowIfNeedsAuthentication, type JiraJsmPort } from '../ports/jira-jsm';
import { createLinkService, type LinkOutput } from '../services/link-service';
import { logEvent } from '../shared/log';
import { messageFor } from '../shared/messages';
import { ForgeKvsStore } from '../storage/kv';
import { readActionInput } from './payload';

export interface LinkRequestsDeps {
  createPort(): JiraJsmPort;
}

const liveDeps: LinkRequestsDeps = {
  createPort: () => new LiveJiraJsm({ store: new ForgeKvsStore(), clock: () => Date.now() }),
};

/**
 * Every failure becomes a fixed message and one log line without free text; only the platform consent error
 * passes through (ADR-0024).
 * Rovo confirms this write action with the user before it runs; LinkService re-validates every key as the user.
 */
export async function runLinkRequests(payload: unknown, deps: LinkRequestsDeps): Promise<LinkOutput> {
  try {
    const input = readActionInput(payload);
    if (input.bugKey === undefined || input.requestKeys === undefined) {
      return { status: 'invalid-input', message: messageFor('invalid-input'), linked: [], rejected: [], moved: [] };
    }
    const service = createLinkService({ port: deps.createPort() });
    return await service.link({ bugKey: input.bugKey, requestKeys: input.requestKeys });
  } catch (err) {
    rethrowIfNeedsAuthentication(err);
    logEvent('action.error', { code: 'unexpected' });
    return { status: 'error', message: messageFor('unexpected'), linked: [], rejected: [], moved: [] };
  }
}

/** Rovo entry point. Forge passes (payload, context); the context is not used. */
export function linkRequests(payload: unknown): Promise<LinkOutput> {
  return runLinkRequests(payload, liveDeps);
}

import { LiveJiraJsm } from '../adapters/live/jira-jsm-live';
import type { JiraJsmPort } from '../ports/jira-jsm';
import { createDraftContextService, type DraftContext } from '../services/draft-context-service';
import { logEvent } from '../shared/log';
import { messageFor } from '../shared/messages';
import { ForgeKvsStore } from '../storage/kv';
import { readActionInput } from './payload';

export interface DraftContextDeps {
  createPort(): JiraJsmPort;
}

const liveDeps: DraftContextDeps = {
  createPort: () => new LiveJiraJsm({ store: new ForgeKvsStore(), clock: () => Date.now() }),
};

/** Never throws: every failure becomes a fixed message and one log line without free text. */
export async function runGetDraftContext(
  payload: unknown,
  deps: DraftContextDeps,
): Promise<DraftContext | { error: string }> {
  try {
    const input = readActionInput(payload);
    if (input.bugKey === undefined) return { error: messageFor('invalid-input') };
    return await createDraftContextService({ port: deps.createPort() }).get({ bugKey: input.bugKey });
  } catch {
    logEvent('action.error', { code: 'unexpected' });
    return { error: messageFor('unexpected') };
  }
}

/** Rovo entry point. Forge passes (payload, context); the context is not used. */
export function getDraftContext(payload: unknown): Promise<DraftContext | { error: string }> {
  return runGetDraftContext(payload, liveDeps);
}

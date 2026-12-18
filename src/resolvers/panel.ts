import Resolver from '@forge/resolver';
import { LiveJiraJsm } from '../adapters/live/jira-jsm-live';
import { rethrowIfNeedsAuthentication, type JiraJsmPort } from '../ports/jira-jsm';
import { createImpactService, type PanelResult } from '../services/impact-service';
import { logEvent } from '../shared/log';
import { messageFor } from '../shared/messages';
import { ForgeKvsStore } from '../storage/kv';

interface PanelContext {
  extension?: { issue?: { key?: unknown } };
}

export interface PanelDeps {
  createPort(clock: () => number): JiraJsmPort;
  clock(): number;
}

const liveDeps: PanelDeps = {
  createPort: (clock) => new LiveJiraJsm({ store: new ForgeKvsStore(), clock }),
  clock: () => Date.now(),
};

/**
 * Takes no client input: the work item key comes only from the Forge context.
 * Every failure becomes the error state with a fixed message, except the platform consent error,
 * which passes through so Forge can show its prompt (ADR-0024).
 */
export async function getImpact(req: { context?: unknown }, deps: PanelDeps = liveDeps): Promise<PanelResult> {
  try {
    const context = (req.context ?? {}) as PanelContext;
    const key = context.extension?.issue?.key;
    if (typeof key !== 'string' || key.length === 0) {
      logEvent('panel.error', { code: 'invalid-input' });
      return { state: 'error', retryable: true, message: messageFor('transient') };
    }
    const port = deps.createPort(deps.clock);
    return await createImpactService({ port, clock: deps.clock }).getPanel(key);
  } catch (err) {
    rethrowIfNeedsAuthentication(err);
    logEvent('panel.error', { code: 'unexpected' });
    return { state: 'error', retryable: true, message: messageFor('transient') };
  }
}

const resolver = new Resolver();
resolver.define('getImpact', (req) => getImpact(req));

export const panelHandler = resolver.getDefinitions();

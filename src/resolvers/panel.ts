import Resolver from '@forge/resolver';
import { runProbe } from '../spikes/probe';

const resolver = new Resolver();

resolver.define('getImpact', (req) => {
  const extension = req.context.extension as { issue?: { key?: string } };
  return { issueKey: extension.issue?.key ?? null };
});

resolver.define('spikeProbe', async (req) => {
  const extension = req.context.extension as { issue?: { key?: string } };
  const probe = String((req.payload as { probe?: string }).probe ?? '');
  return runProbe(probe, extension.issue?.key ?? '');
});

export const panelHandler = resolver.getDefinitions();

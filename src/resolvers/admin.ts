import { randomUUID } from 'node:crypto';
import Resolver from '@forge/resolver';
import { LiveDemoData } from '../adapters/live/demo-data-live';
import type { DemoDataPort } from '../ports/demo-data';
import {
  ApiError,
  NotVisibleError,
  TransientApiError,
  rethrowIfNeedsAuthentication,
  type JiraJsmPort,
} from '../ports/jira-jsm';
import { createSeeder, type Seeder, type SeedProgress, type SeedStatusView } from '../services/seeder/seeder';
import { logEvent, type ErrorCode } from '../shared/log';
import { adminMessageFor, type AdminOperation } from '../shared/messages';
import { ForgeKvsStore, type KeyValueStore } from '../storage/kv';

/** What the admin page receives: data, or one fixed message for one error code. */
export type AdminResult<T> = { ok: true; data: T } | { ok: false; code: ErrorCode; message: string };

export interface AdminRequest {
  context?: unknown;
  payload?: unknown;
}

export interface AdminDeps {
  createPort(clock: () => number): DemoDataPort & JiraJsmPort;
  store: KeyValueStore;
  clock(): number;
  newId(): string;
}

const liveStore = new ForgeKvsStore();
const liveDeps: AdminDeps = {
  createPort: (clock) => new LiveDemoData({ store: liveStore, clock }),
  store: liveStore,
  clock: () => Date.now(),
  newId: () => randomUUID(),
};

class InvalidInputError extends Error {}

function fail(operation: AdminOperation, code: ErrorCode): AdminResult<never> {
  return { ok: false, code, message: adminMessageFor(operation, code) };
}

function codeFor(err: unknown): { code: ErrorCode; status?: number } {
  if (err instanceof InvalidInputError) return { code: 'invalid-input' };
  if (err instanceof NotVisibleError) return { code: 'not-visible' };
  if (err instanceof TransientApiError) return { code: 'transient' };
  if (err instanceof ApiError) return { code: 'api-error', status: err.status };
  return { code: 'unexpected' };
}

/** The account comes from the Forge invocation context only; the payload is never consulted. */
function accountIdFrom(context: unknown): string {
  const id = (context as { accountId?: unknown } | undefined)?.accountId;
  if (typeof id !== 'string' || id.length === 0) throw new Error('missing account');
  return id;
}

async function run<T>(
  operation: AdminOperation,
  req: AdminRequest,
  deps: AdminDeps,
  use: (seeder: Seeder) => Promise<T>,
): Promise<AdminResult<T>> {
  try {
    const port = deps.createPort(deps.clock);
    if (!(await port.isSiteAdmin())) {
      logEvent('admin.error', { code: 'not-admin' });
      return fail(operation, 'not-admin');
    }
    const seeder = createSeeder({
      port,
      store: deps.store,
      clock: deps.clock,
      newId: deps.newId,
      accountId: accountIdFrom(req.context),
    });
    return { ok: true, data: await use(seeder) };
  } catch (err) {
    rethrowIfNeedsAuthentication(err);
    const { code, status } = codeFor(err);
    logEvent('admin.error', status === undefined ? { code } : { code, status });
    return fail(operation, code);
  }
}

export function getSeedStatus(req: AdminRequest, deps: AdminDeps = liveDeps): Promise<AdminResult<SeedStatusView>> {
  return run('status', req, deps, (seeder) => seeder.status());
}

export function seedStep(req: AdminRequest, deps: AdminDeps = liveDeps): Promise<AdminResult<SeedProgress>> {
  return run('load', req, deps, (seeder) => {
    const payload = (req.payload ?? {}) as { serviceDeskId?: unknown; engineeringProjectKey?: unknown };
    const { serviceDeskId, engineeringProjectKey } = payload;
    // Both picks or neither: with neither, a recorded load supplies the projects and no ledger refuses the step.
    if (serviceDeskId === undefined && engineeringProjectKey === undefined) return seeder.loadStep();
    if (typeof serviceDeskId !== 'string' || typeof engineeringProjectKey !== 'string') throw new InvalidInputError();
    return seeder.loadStep({ serviceDeskId, engineeringProjectKey });
  });
}

export function removeStep(req: AdminRequest, deps: AdminDeps = liveDeps): Promise<AdminResult<SeedProgress>> {
  return run('remove', req, deps, (seeder) => seeder.removeStep());
}

const resolver = new Resolver();
resolver.define('getSeedStatus', (req) => getSeedStatus(req));
resolver.define('seedStep', (req) => seedStep(req));
resolver.define('removeStep', (req) => removeStep(req));
export const adminHandler = resolver.getDefinitions();

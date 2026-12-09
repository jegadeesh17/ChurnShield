import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryJiraJsm } from '../../src/adapters/fake/jira-jsm-fake';
import { getImpact, type PanelDeps } from '../../src/resolvers/panel';
import { removeStep, seedStep, type AdminDeps } from '../../src/resolvers/admin';
import { ApiError, TransientApiError } from '../../src/ports/jira-jsm';
import { DATASET, ORGANIZATION_NAMES } from '../../src/services/seeder/dataset';
import { MemoryStore } from '../../src/storage/kv';

const NOW = Date.UTC(2026, 11, 15, 10, 0, 0);
const ACCOUNT_ID = 'acct-1';
const EMAIL = 'jane.doe@acme-demo.example';
const OTHER_EMAIL = 'omar.haddad@globex-demo.example';
const REPORTER = 'Jane Doe';
const OTHER_REPORTER = 'Omar Haddad';
const CUSTOMER_ORG = 'Acme Demo Corp';
const CUSTOMER_SUMMARY = 'Jane Doe from Acme Demo Corp cannot sign in';

/** Everything a customer could appear as: emails, reporter names, organization names, request summaries. */
const FORBIDDEN = [
  EMAIL,
  OTHER_EMAIL,
  REPORTER,
  OTHER_REPORTER,
  CUSTOMER_ORG,
  CUSTOMER_SUMMARY,
  ...ORGANIZATION_NAMES,
  ...DATASET.map((d) => d.summary),
].map((s) => s.toLowerCase());

function makeFake(): InMemoryJiraJsm {
  const fake = new InMemoryJiraJsm({
    projects: [
      { key: 'ITS', name: 'IT Support', type: 'service_desk', serviceDeskId: '1' },
      { key: 'PLAT', name: 'Platform', type: 'software' },
    ],
    issues: [
      { key: 'PLAT-900', projectKey: 'PLAT', summary: 'Sign-in fails', priorityName: 'Low' },
      {
        key: 'ITS-900',
        projectKey: 'ITS',
        summary: CUSTOMER_SUMMARY,
        description: `Please contact ${EMAIL} or ${OTHER_EMAIL}`,
        reporterDisplayName: REPORTER,
        reporterAccountId: 'someone-else',
        organizations: [{ id: '70', name: CUSTOMER_ORG }],
        sla: { kind: 'running', breachAtMs: NOW + 3_600_000 },
      },
      {
        key: 'ITS-901',
        projectKey: 'ITS',
        summary: `${OTHER_REPORTER} is locked out`,
        reporterDisplayName: OTHER_REPORTER,
        reporterAccountId: 'someone-else',
        organizations: [{ id: '71', name: ORGANIZATION_NAMES[1] }],
      },
    ],
    links: [
      { from: 'PLAT-900', to: 'ITS-900', type: 'Relates' },
      { from: 'PLAT-900', to: 'ITS-901', type: 'Relates' },
    ],
  });
  fake.now = () => NOW;
  fake.accountId = ACCOUNT_ID;
  return fake;
}

let lines: string[];

function captureConsole(): void {
  lines = [];
  const record = (...args: unknown[]): void => {
    lines.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
  };
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation(record);
  }
}

beforeEach(captureConsole);
afterEach(() => vi.restoreAllMocks());

describe('log lines contain no customer data (AC-49)', () => {
  it('stay free of customer emails, names, organizations and summaries through load, panel errors and removal', async () => {
    const fake = makeFake();
    const store = new MemoryStore();
    let n = 0;
    const adminDeps: AdminDeps = { createPort: () => fake, store, clock: () => NOW, newId: () => `id-${++n}` };
    const request = { context: { accountId: ACCOUNT_ID } };
    const loadRequest = { ...request, payload: { serviceDeskId: '1', engineeringProjectKey: 'PLAT' } };
    const panelDeps: PanelDeps = { createPort: () => fake, clock: () => NOW };
    const panelContext = { context: { extension: { issue: { key: 'PLAT-900' } } } };

    // Panel: one healthy load, then injected errors whose messages carry customer data.
    const healthy = await getImpact(panelContext, panelDeps);
    expect(healthy.state).toBe('ok');
    fake.failNext('getRequests', new TransientApiError(`upstream said ${EMAIL} ${REPORTER}`));
    expect((await getImpact(panelContext, panelDeps)).state).toBe('error');
    fake.failNext('getBug', new ApiError(500));
    expect((await getImpact(panelContext, panelDeps)).state).toBe('error');
    fake.failNext('getSla', new Error(`boom ${OTHER_EMAIL} ${CUSTOMER_ORG} ${CUSTOMER_SUMMARY}`));
    expect((await getImpact(panelContext, panelDeps)).state).toBe('error');

    // Seeder: one load step fails with customer data in the error, then a full load.
    fake.failNext('createRequest', new TransientApiError(`bad ${EMAIL} ${ORGANIZATION_NAMES[0]}`));
    const failed = await seedStep(loadRequest, adminDeps);
    expect(failed.ok).toBe(false);
    let loaded = false;
    for (let i = 0; i < 100 && !loaded; i++) {
      const result = await seedStep(loadRequest, adminDeps);
      expect(result.ok).toBe(true);
      if (result.ok) loaded = result.data.done;
    }
    expect(loaded).toBe(true);

    // Seeder removal, with one failing step first.
    fake.failNext('deleteIssue', new ApiError(500));
    await removeStep(request, adminDeps);
    let removed = false;
    for (let i = 0; i < 100 && !removed; i++) {
      const result = await removeStep(request, adminDeps);
      if (result.ok) removed = result.data.done;
    }
    expect(removed).toBe(true);

    // Not an administrator.
    fake.asAdmin = false;
    expect((await seedStep(loadRequest, adminDeps)).ok).toBe(false);

    // The scan is only meaningful if the run really logged errors and seeder phases.
    for (const event of ['panel.error', 'admin.error', 'seed.phase.done']) {
      expect(lines.some((l) => l.includes(event)), event).toBe(true);
    }
    for (const line of lines) {
      const lower = line.toLowerCase();
      for (const forbidden of FORBIDDEN) expect(lower, line).not.toContain(forbidden);
      expect(lower, line).not.toMatch(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/);
    }
  });
});

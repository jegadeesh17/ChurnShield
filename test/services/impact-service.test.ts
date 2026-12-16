import { afterEach, describe, expect, it, vi } from 'vitest';
import { NEEDS_AUTHENTICATION_ERR } from '@forge/api/out/api/errors';
import { InMemoryJiraJsm, type FakeIssue } from '../../src/adapters/fake/jira-jsm-fake';
import { ApiError, NotVisibleError, TransientApiError } from '../../src/ports/jira-jsm';
import { createImpactService } from '../../src/services/impact-service';
import { BUG_KEY, SCENARIOS } from '../contract/scenarios';

const NOW = Date.UTC(2026, 11, 15, 10, 0, 0);
const H = 3_600_000;
const make = (data = structuredClone(SCENARIOS['three-linked'])) => {
  const port = new InMemoryJiraJsm(data);
  return { port, service: createImpactService({ port, clock: () => NOW }) };
};
const ok = async (service: ReturnType<typeof make>['service']) => {
  const r = await service.getPanel(BUG_KEY);
  if (r.state !== 'ok') throw new Error(`expected ok, got ${r.state}`);
  return r;
};

afterEach(() => vi.restoreAllMocks());

describe('guards', () => {
  it('returns jsm-missing without reading the bug (AC-40)', async () => {
    const { port, service } = make(structuredClone(SCENARIOS['jsm-missing']));
    expect(await service.getPanel(BUG_KEY)).toEqual({ state: 'jsm-missing' });
    expect(port.callLog).toEqual(['getJsmStatus']);
  });

  it('returns not-visible when the user cannot view the bug', async () => {
    const { service } = make(structuredClone(SCENARIOS['invisible-bug']));
    expect(await service.getPanel(BUG_KEY)).toEqual({ state: 'not-visible' });
  });

  it('returns not-engineering for a work item in a service project (AC-47)', async () => {
    const { service } = make();
    expect(await service.getPanel('SUP-1')).toEqual({ state: 'not-engineering' });
  });
});

describe('figures', () => {
  it('counts 3 open linked requests and evaluates at the clock time (AC-1)', async () => {
    const r = await ok(make().service);
    expect(r.impact.openCount).toBe(3);
    expect(r.evaluatedAt).toBe('2026-12-15T10:00:00.000Z');
    expect(r.priorityName).toBe('Low');
    expect(r.truncated).toBe(false);
  });

  it('reports breached and near-breach counts (AC-2)', async () => {
    const data = structuredClone(SCENARIOS['three-linked']);
    const sla = (key: string, s: FakeIssue['sla']) => {
      data.issues.find((i) => i.key === key)!.sla = s;
    };
    sla('SUP-1', { kind: 'breached' });
    sla('SUP-2', { kind: 'running', breachAtMs: NOW + H });
    sla('SUP-3', { kind: 'running', breachAtMs: NOW + 20 * H });
    const r = await ok(make(data).service);
    expect(r.impact.breachedCount).toBe(1);
    expect(r.impact.nearBreachCount).toBe(1);
  });

  it('returns the priority name and level for the same inputs (AC-6)', async () => {
    const r = await ok(make().service);
    // 3 requests + 3 for the breached SUP-1 + 3 organizations x 2 = 12
    expect(r.impact.score).toBe(12);
    expect(r.priorityName).toBe('Low');
    expect(r.impact.level).toBe('Critical');
    expect(r.impact.mismatch).toBe(true);
  });

  describe('priority recognised by name, then by system id (AC-10, AC-71, AC-72)', () => {
    const withPriority = (priorityName: string | null, priorityId?: string | null) => {
      const data = structuredClone(SCENARIOS['three-linked']);
      const bug = data.issues.find((i) => i.key === BUG_KEY)!;
      bug.priorityName = priorityName;
      if (priorityId !== undefined) bug.priorityId = priorityId;
      return make(data);
    };

    it("shows a mismatch for a translated Low priority ('Niedrig', id 4)", async () => {
      const r = await ok(withPriority('Niedrig', '4').service);
      expect(r.priorityName).toBe('Niedrig');
      expect(r.impact.impliedLevel).toBe('Low');
      expect(r.impact.priorityRecognised).toBe(true);
      expect(r.impact.mismatch).toBe(true);
    });

    it("recognises a translated Highest priority ('Höchste', id 1) with no mismatch", async () => {
      const r = await ok(withPriority('Höchste', '1').service);
      expect(r.impact.impliedLevel).toBe('Critical');
      expect(r.impact.mismatch).toBe(false);
    });

    it("does not recognise a custom priority ('P3', id 10001) and makes no mismatch check", async () => {
      const r = await ok(withPriority('P3', '10001').service);
      expect(r.impact.level).toBe('Critical');
      expect(r.impact.priorityRecognised).toBe(false);
      expect(r.impact.mismatch).toBe(false);
    });

    it('does not recognise a priority with no name and no id', async () => {
      const r = await ok(withPriority(null).service);
      expect(r.priorityName).toBeNull();
      expect(r.impact.priorityRecognised).toBe(false);
      expect(r.impact.mismatch).toBe(false);
    });

    it('lets the standard English name win over a conflicting id', async () => {
      const r = await ok(withPriority('Low', '1').service);
      expect(r.impact.impliedLevel).toBe('Low');
      expect(r.impact.mismatch).toBe(true);
    });

    it('derives the id of a standard priority when the site gives none (standard names behave as before)', async () => {
      const r = await ok(withPriority('Critical').service);
      expect(r.impact.impliedLevel).toBe('Critical');
      expect(r.impact.mismatch).toBe(false);
    });
  });

  it('lists organizations and the request with none (AC-29, AC-30)', async () => {
    const data = structuredClone(SCENARIOS['three-linked']);
    data.issues.find((i) => i.key === 'SUP-1')!.organizations = [{ id: 'a', name: 'Acme' }];
    data.issues.find((i) => i.key === 'SUP-2')!.organizations = [{ id: 'b', name: 'Beta' }];
    data.issues.find((i) => i.key === 'SUP-3')!.organizations = [{ id: 'a', name: 'Acme' }];
    const r = await ok(make(data).service);
    expect(r.impact.organizations).toEqual([
      { name: 'Acme', requestCount: 2 },
      { name: 'Beta', requestCount: 1 },
    ]);
    expect(r.impact.distinctOrganizationCount).toBe(2);
    data.issues.find((i) => i.key === 'SUP-3')!.organizations = [];
    const r2 = await ok(make(data).service);
    expect(r2.impact.noOrganizationCount).toBe(1);
  });

  it('gives the nearest running SLA (AC-31)', async () => {
    const data = structuredClone(SCENARIOS['three-linked']);
    data.issues.find((i) => i.key === 'SUP-1')!.sla = { kind: 'running', breachAtMs: NOW + 5 * H };
    data.issues.find((i) => i.key === 'SUP-2')!.sla = { kind: 'running', breachAtMs: NOW + 2 * H };
    const r = await ok(make(data).service);
    expect(r.impact.nearestBreach).toEqual({ requestKey: 'SUP-2', remainingMs: 2 * H });
  });
});

describe('visibility and resolved requests', () => {
  it('leaves requests the user cannot view out of every figure (AC-11)', async () => {
    const r = await ok(make(structuredClone(SCENARIOS['invisible-request'])).service);
    expect(r.impact.openCount).toBe(1);
    expect(r.impact.rows.map((x) => x.key)).toEqual(['SUP-1']);
    expect(r.impact.organizations.map((o) => o.name)).not.toContain('Fixture Org 2');
  });

  it('keeps a request whose SLA read is not viewable, labelled and with no SLA points (AC-11)', async () => {
    const { port, service } = make();
    port.failNext('getSla', new NotVisibleError());
    const r = await ok(service);
    expect(r.impact.openCount).toBe(3);
    expect(r.impact.unavailableSlaCount).toBe(1);
    expect(r.impact.rows.filter((x) => x.slaLabel === 'SLA not visible to you')).toHaveLength(1);
    expect(r.impact.organizations.reduce((n, o) => n + o.requestCount, 0)).toBe(3);
  });

  it('counts every open request and organization when no SLA is viewable (AC-11)', async () => {
    const data = structuredClone(SCENARIOS['three-linked']);
    data.slaInvisibleKeys = ['SUP-1', 'SUP-2', 'SUP-3'];
    const r = await ok(make(data).service);
    expect(r.impact.openCount).toBe(3);
    expect(r.impact.distinctOrganizationCount).toBe(3);
    expect(r.impact.unavailableSlaCount).toBe(3);
    expect(r.impact.rows.every((x) => x.slaLabel === 'SLA not visible to you' && x.remainingMs === null)).toBe(true);
    // 3 open requests + 3 organizations x 2, and no SLA points
    expect(r.impact.score).toBe(9);
  });

  it('scores only the viewable SLAs when viewable and unavailable ones are mixed (AC-74)', async () => {
    const data = structuredClone(SCENARIOS['three-linked']);
    const sla = (key: string, s: FakeIssue['sla']) => {
      data.issues.find((i) => i.key === key)!.sla = s;
    };
    sla('SUP-1', { kind: 'breached' });
    sla('SUP-2', { kind: 'breached' }); // hidden below, so it must not count
    sla('SUP-3', { kind: 'running', breachAtMs: NOW + H });
    data.slaInvisibleKeys = ['SUP-2'];
    const r = await ok(make(data).service);
    expect(r.impact.breachedCount).toBe(1);
    expect(r.impact.nearBreachCount).toBe(1);
    expect(r.impact.unavailableSlaCount).toBe(1);
    // 3 open + 3 for breached + 2 for near breach + 3 organizations x 2
    expect(r.impact.score).toBe(14);
  });

  it('still excludes a request the user cannot view at all, even when another SLA is hidden (AC-11)', async () => {
    const data = structuredClone(SCENARIOS['invisible-request']);
    data.slaInvisibleKeys = ['SUP-1'];
    const r = await ok(make(data).service);
    expect(r.impact.openCount).toBe(1);
    expect(r.impact.unavailableSlaCount).toBe(1);
    expect(r.impact.rows.map((x) => x.key)).toEqual(['SUP-1']);
  });

  it('does not count a resolved request as unavailable, and does not read its SLA (AC-5)', async () => {
    const data = structuredClone(SCENARIOS['resolved-request']);
    data.slaInvisibleKeys = ['SUP-2'];
    const { port, service } = make(data);
    const r = await ok(service);
    expect(r.impact.openCount).toBe(1);
    expect(r.impact.resolvedCount).toBe(1);
    expect(r.impact.unavailableSlaCount).toBe(0);
    expect(port.callLog).not.toContain('getSla:SUP-2');
  });

  it('excludes resolved requests and does not read their SLA (AC-5)', async () => {
    const { port, service } = make(structuredClone(SCENARIOS['resolved-request']));
    const r = await ok(service);
    expect(r.impact.openCount).toBe(1);
    expect(r.impact.resolvedCount).toBe(1);
    expect(port.callLog).toContain('getSla:SUP-1');
    expect(port.callLog).not.toContain('getSla:SUP-2');
  });

  it('ignores linked work items that are not service requests', async () => {
    const data = structuredClone(SCENARIOS['three-linked']);
    data.issues.push({ key: 'ENG-2', projectKey: 'ENG', summary: 'Other bug' });
    data.links!.push({ from: BUG_KEY, to: 'ENG-2', type: 'Relates' });
    const r = await ok(make(data).service);
    expect(r.impact.openCount).toBe(3);
  });
});

describe('cap', () => {
  it('evaluates 50 of 51 linked requests and sets truncated', async () => {
    const data = structuredClone(SCENARIOS['three-linked']);
    data.issues = data.issues.filter((i) => i.projectKey === 'ENG');
    data.links = [];
    for (let n = 1; n <= 51; n++) {
      data.issues.push({ key: `SUP-${n}`, projectKey: 'SUP', summary: `Request ${n}` });
      data.links.push({ from: BUG_KEY, to: `SUP-${n}`, type: 'Relates' });
    }
    const { port, service } = make(data);
    const r = await ok(service);
    expect(r.impact.openCount).toBe(50);
    expect(r.truncated).toBe(true);
    expect(port.callLog.filter((c) => c.startsWith('getSla:'))).toHaveLength(50);
  });
});

describe('AC-88: linked key cap', () => {
  const withLinks = (keys: string[]) => {
    const data = structuredClone(SCENARIOS['three-linked']);
    data.issues = data.issues.filter((i) => i.projectKey === 'ENG');
    data.links = keys.map((to) => ({ from: BUG_KEY, to, type: 'Relates' }));
    for (const key of keys) data.issues.push({ key, projectKey: 'SUP', summary: `Request ${key}` });
    const built = make(data);
    const read = vi.spyOn(built.port, 'getRequests');
    return { ...built, read };
  };
  const supKeys = (n: number) => Array.from({ length: n }, (_, i) => `SUP-${i + 1}`);
  const asked = (read: { mock: { calls: unknown[][] } }): string[] => read.mock.calls.flatMap((c) => c[0] as string[]);

  it('reads only the first 200 of 1,000 linked keys in numeric-aware key order and sets truncated', async () => {
    const keys = supKeys(1000).reverse(); // port returns them in no particular order
    const { service, read } = withLinks(keys);
    const r = await ok(service);
    expect(read).toHaveBeenCalledTimes(1);
    expect(asked(read)).toEqual(supKeys(200));
    expect(asked(read).slice(0, 10)).toEqual(['SUP-1', 'SUP-2', 'SUP-3', 'SUP-4', 'SUP-5', 'SUP-6', 'SUP-7', 'SUP-8', 'SUP-9', 'SUP-10']);
    expect(r.truncated).toBe(true);
    expect(r.impact.openCount).toBe(50); // the 50 visible-request cap still applies after the key cap
  });

  it('exactly 200 linked keys of which at most 50 are requests are not truncated', async () => {
    const data = structuredClone(SCENARIOS['three-linked']);
    data.issues = data.issues.filter((i) => i.projectKey === 'ENG');
    data.links = [];
    for (let n = 1; n <= 200; n++) {
      const key = n <= 50 ? `SUP-${n}` : `ENG-${n + 100}`;
      data.issues.push({ key, projectKey: n <= 50 ? 'SUP' : 'ENG', summary: key });
      data.links.push({ from: BUG_KEY, to: key, type: 'Relates' });
    }
    const { port, service } = make(data);
    const read = vi.spyOn(port, 'getRequests');
    const r = await ok(service);
    expect(asked(read)).toHaveLength(200);
    expect(r.truncated).toBe(false);
    expect(r.impact.openCount).toBe(50);
  });

  it('201 linked keys are truncated and the last key in order is left out', async () => {
    const data = structuredClone(SCENARIOS['three-linked']);
    data.issues = data.issues.filter((i) => i.projectKey === 'ENG');
    data.links = [];
    for (let n = 1; n <= 201; n++) {
      const key = `ENG-${n + 100}`;
      data.issues.push({ key, projectKey: 'ENG', summary: key });
      data.links.push({ from: BUG_KEY, to: key, type: 'Relates' });
    }
    const { port, service } = make(data);
    const read = vi.spyOn(port, 'getRequests');
    const r = await ok(service);
    expect(asked(read)).toHaveLength(200);
    expect(asked(read)).not.toContain('ENG-301');
    expect(r.truncated).toBe(true);
    expect(r.impact.openCount).toBe(0);
  });

  it('sorts across projects by project key, then issue number', async () => {
    const { service, read } = withLinks(['SUP-10', 'SUP-2', 'SUP-1']);
    await ok(service);
    expect(asked(read)).toEqual(['SUP-1', 'SUP-2', 'SUP-10']);
  });

  it('counts a duplicated linked key once', async () => {
    const data = structuredClone(SCENARIOS['three-linked']);
    const { port, service } = make(data);
    vi.spyOn(port, 'getBug').mockResolvedValue({
      key: BUG_KEY,
      summary: 'x',
      priorityName: 'Low',
      priorityId: '4',
      projectType: 'software',
      linkedIssueKeys: ['SUP-1', 'SUP-1', 'SUP-2', 'SUP-1'],
    });
    const read = vi.spyOn(port, 'getRequests');
    const r = await ok(service);
    expect(asked(read)).toEqual(['SUP-1', 'SUP-2']);
    expect(r.impact.openCount).toBe(2);
    expect(r.truncated).toBe(false);
  });

  it('AC-11: a linked request the user cannot view stays excluded', async () => {
    const data = structuredClone(SCENARIOS['invisible-request']);
    const r = await ok(make(data).service);
    expect(r.impact.openCount).toBe(1);
  });
});

describe('errors are all-or-nothing (AC-44)', () => {
  it.each([
    ['getJsmStatus', new TransientApiError()],
    ['getBug', new TransientApiError()],
    ['getRequests', new ApiError(400)],
    ['getSla', new TransientApiError()],
  ])('%s failing gives the error state with no figures', async (method, error) => {
    const { port, service } = make();
    port.failNext(method, error);
    const r = await service.getPanel(BUG_KEY);
    expect(r).toEqual({ state: 'error', retryable: true, message: 'Could not load customer requests. Try again.' });
  });

  it('still fails the panel when a transient error hits one SLA read among hidden ones (AC-44)', async () => {
    const data = structuredClone(SCENARIOS['three-linked']);
    data.slaInvisibleKeys = ['SUP-1'];
    const { port, service } = make(data);
    port.failNext('getSla', new TransientApiError());
    expect((await service.getPanel(BUG_KEY)).state).toBe('error');
  });

  it('logs the error once with code and status only', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { port, service } = make();
    port.failNext('getRequests', new ApiError(418, 'jane@example.com leaked body'));
    await service.getPanel(BUG_KEY);
    expect(spy).toHaveBeenCalledTimes(1);
    const line = JSON.parse(spy.mock.calls[0][0] as string);
    expect(line).toEqual({ event: 'panel.error', code: 'api-error', status: 418, issueKey: BUG_KEY });
    expect(spy.mock.calls[0][0]).not.toContain('jane');
  });

  it('turns an unexpected exception into the same error state', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const { port, service } = make();
    port.failNext('getBug', new Error('boom'));
    expect((await service.getPanel(BUG_KEY)).state).toBe('error');
  });
});

describe('observeRequests with hidden SLAs (AC-11)', () => {
  it('keeps the requests and counts the hidden SLAs', async () => {
    const data = structuredClone(SCENARIOS['three-linked']);
    data.slaInvisibleKeys = ['SUP-2'];
    const { service } = make(data);
    const impact = await service.observeRequests(['SUP-1', 'SUP-2', 'SUP-3']);
    expect(impact.openCount).toBe(3);
    expect(impact.unavailableSlaCount).toBe(1);
  });
});

describe('consent error (AC-66)', () => {
  it('rejects with the same object from the first port call and from a later one, and logs nothing', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const consent = new Error('needs authentication');
    consent.name = NEEDS_AUTHENTICATION_ERR;
    for (const method of ['getJsmStatus', 'getBug', 'getRequests']) {
      const { port, service } = make();
      port.failNext(method, consent);
      await expect(service.getPanel(BUG_KEY)).rejects.toBe(consent);
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it('passes through from an SLA read too, not treated as a hidden SLA', async () => {
    const consent = new Error('needs authentication');
    consent.name = NEEDS_AUTHENTICATION_ERR;
    const { port, service } = make();
    port.failNext('getSla', consent);
    await expect(service.getPanel(BUG_KEY)).rejects.toBe(consent);
  });
});

describe('read-only (AC-32)', () => {
  it('writes nothing', async () => {
    const { port, service } = make();
    await service.getPanel(BUG_KEY);
    expect(port.writeLog).toEqual([]);
  });
});

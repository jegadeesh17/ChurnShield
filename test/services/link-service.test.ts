import { afterEach, describe, expect, it, vi } from 'vitest';
import { InMemoryJiraJsm, type FakeData, type FakeIssue } from '../../src/adapters/fake/jira-jsm-fake';
import { ApiError, NotVisibleError, TransientApiError } from '../../src/ports/jira-jsm';
import { createImpactService } from '../../src/services/impact-service';
import { createLinkService, type LinkOutput } from '../../src/services/link-service';
import { linkResultMessage, messageFor } from '../../src/shared/messages';

const projects: FakeData['projects'] = [
  { key: 'ENG', name: 'Engineering', type: 'software' },
  { key: 'SUP', name: 'Support', type: 'service_desk', serviceDeskId: '1' },
];
const bug: FakeIssue = { key: 'ENG-1', projectKey: 'ENG', summary: 'SSO loop', priorityName: 'Low' };
const req = (n: number, extra: Partial<FakeIssue> = {}): FakeIssue => ({
  key: `SUP-${n}`,
  projectKey: 'SUP',
  summary: `Request ${n}`,
  ...extra,
});
const make = (issues: FakeIssue[], links: FakeData['links'] = [], extra: Partial<FakeData> = {}) => {
  const port = new InMemoryJiraJsm({ projects, issues: [bug, ...issues], links, ...extra });
  return { port, service: createLinkService({ port }) };
};
const link = (service: ReturnType<typeof make>['service'], requestKeys: string, bugKey = 'ENG-1') =>
  service.link({ bugKey, requestKeys });
const reasons = (out: LinkOutput) => Object.fromEntries(out.rejected.map((r) => [r.key, r.reason]));
const linkWrites = (port: InMemoryJiraJsm) => port.writeLog.filter((w) => w.method === 'createRelatesLink');

afterEach(() => vi.restoreAllMocks());

describe('guards', () => {
  it('returns invalid-input for a malformed bug key without calling the port', async () => {
    const { port, service } = make([req(1)]);
    const out = await link(service, 'SUP-1', 'x" OR 1=1');
    expect(out).toEqual({ status: 'invalid-input', message: messageFor('invalid-input'), linked: [], rejected: [] });
    expect(port.callLog).toEqual([]);
  });

  it('returns invalid-input when no request keys are given', async () => {
    const { port, service } = make([req(1)]);
    const out = await link(service, ' , ');
    expect(out.status).toBe('invalid-input');
    expect(out.linked).toEqual([]);
    expect(port.callLog).toEqual([]);
  });

  it('AC-42: returns jsm-missing when Jira Service Management is missing', async () => {
    const { port, service } = make([req(1)], [], { jsmAvailable: false });
    const out = await link(service, 'SUP-1');
    expect(out.status).toBe('jsm-missing');
    expect(out.message).toBe(messageFor('jsm-missing'));
    expect(port.callLog).toEqual(['getJsmStatus']);
    expect(port.writeLog).toEqual([]);
  });

  it('returns not-visible and links nothing for a bug the user cannot view', async () => {
    const { port, service } = make([req(1)], [], { invisibleKeys: ['ENG-1'] });
    const out = await link(service, 'SUP-1');
    expect(out).toEqual({ status: 'not-visible', message: messageFor('not-visible'), linked: [], rejected: [] });
    expect(port.writeLog).toEqual([]);
  });

  it('returns invalid-input when the "bug" is a service request', async () => {
    const { port, service } = make([req(1), req(2)]);
    const out = await link(service, 'SUP-2', 'SUP-1');
    expect(out.status).toBe('invalid-input');
    expect(out.message).toBe(messageFor('not-engineering'));
    expect(port.writeLog).toEqual([]);
  });
});

describe('AC-19: validation as the user at call time', () => {
  it('links open, visible, unlinked service requests', async () => {
    const { port, service } = make([req(1), req(2)]);
    const out = await link(service, 'SUP-1, SUP-2');
    expect(out.status).toBe('ok');
    expect(out.linked).toEqual(['SUP-1', 'SUP-2']);
    expect(out.rejected).toEqual([]);
    expect(out.message).toBe(linkResultMessage(2, 0));
    expect(linkWrites(port)).toEqual([
      { method: 'createRelatesLink', bugKey: 'ENG-1', requestKey: 'SUP-1' },
      { method: 'createRelatesLink', bugKey: 'ENG-1', requestKey: 'SUP-2' },
    ]);
  });

  it('rejects each bad key with exactly one reason and still links the good ones', async () => {
    const { port, service } = make(
      [
        req(1),
        req(2, { statusCategory: 'done', statusName: 'Done' }),
        req(3),
        req(4),
        { key: 'ENG-9', projectKey: 'ENG', summary: 'Other bug' },
      ],
      [{ from: 'ENG-1', to: 'SUP-3', type: 'Blocks' }],
      { invisibleKeys: ['SUP-4'] },
    );
    const out = await link(service, 'SUP-1,SUP-2,SUP-3,SUP-4,SUP-404,ENG-9,ENG-1,not-a-key,SUP-1');
    expect(out.status).toBe('ok');
    expect(out.linked).toEqual(['SUP-1']);
    expect(reasons(out)).toEqual({
      'SUP-1': 'duplicate-in-input',
      'SUP-2': 'resolved',
      'SUP-3': 'already-linked',
      'SUP-4': 'not-found-or-not-visible',
      'SUP-404': 'not-found-or-not-visible',
      'ENG-9': 'not-a-service-request',
      'ENG-1': 'is-the-bug',
      'not-a-key': 'invalid-key',
    });
    expect(out.rejected).toHaveLength(8);
    expect(linkWrites(port)).toHaveLength(1);
    expect(out.message).toBe(linkResultMessage(1, 8));
  });

  it('does not reveal whether an invisible key exists (same reason as a missing key)', async () => {
    const { service } = make([req(1)], [], { invisibleKeys: ['SUP-1'] });
    const out = await link(service, 'SUP-1,SUP-2');
    expect(reasons(out)).toEqual({ 'SUP-1': 'not-found-or-not-visible', 'SUP-2': 'not-found-or-not-visible' });
  });

  it('counts a link of any type and either direction as already linked', async () => {
    const { port, service } = make(
      [req(1), req(2)],
      [
        { from: 'SUP-1', to: 'ENG-1', type: 'Duplicate' },
        { from: 'ENG-1', to: 'SUP-2', type: 'Relates' },
      ],
    );
    const out = await link(service, 'SUP-1,SUP-2');
    expect(out.linked).toEqual([]);
    expect(reasons(out)).toEqual({ 'SUP-1': 'already-linked', 'SUP-2': 'already-linked' });
    expect(linkWrites(port)).toEqual([]);
  });

  it('never calls the port with an invalid key', async () => {
    const { port, service } = make([req(1)]);
    await link(service, 'SUP-1" OR project = X, ../../etc');
    expect(port.callLog).not.toContain('getRequests');
    expect(linkWrites(port)).toEqual([]);
  });
});

describe('AC-20: no duplicate links', () => {
  it('creates one link when the same key is given twice', async () => {
    const { port, service } = make([req(1)]);
    const out = await link(service, 'SUP-1,SUP-1');
    expect(out.linked).toEqual(['SUP-1']);
    expect(out.rejected).toEqual([{ key: 'SUP-1', reason: 'duplicate-in-input' }]);
    expect(linkWrites(port)).toHaveLength(1);
  });

  it('creates no second link when the same call is repeated', async () => {
    const { port, service } = make([req(1)]);
    await link(service, 'SUP-1');
    const second = await link(service, 'SUP-1');
    expect(second.linked).toEqual([]);
    expect(second.rejected).toEqual([{ key: 'SUP-1', reason: 'already-linked' }]);
    expect(linkWrites(port)).toHaveLength(1);
    expect(port.links).toHaveLength(1);
  });
});

describe('call limit', () => {
  it('processes the first 10 keys and rejects the rest as over-limit', async () => {
    const issues = Array.from({ length: 12 }, (_, i) => req(i + 1));
    const { port, service } = make(issues);
    const out = await link(service, issues.map((i) => i.key).join(','));
    expect(out.linked).toEqual(issues.slice(0, 10).map((i) => i.key));
    expect(out.rejected).toEqual([
      { key: 'SUP-11', reason: 'over-limit' },
      { key: 'SUP-12', reason: 'over-limit' },
    ]);
    expect(linkWrites(port)).toHaveLength(10);
  });
});

describe('failures on one key', () => {
  it('reports a not-visible failure on one key and still links the others', async () => {
    const { port, service } = make([req(1), req(2), req(3)]);
    port.failNext('createRelatesLink', new NotVisibleError());
    const out = await link(service, 'SUP-1,SUP-2,SUP-3');
    expect(out.status).toBe('ok');
    expect(out.linked).toEqual(['SUP-2', 'SUP-3']);
    expect(out.rejected).toEqual([{ key: 'SUP-1', reason: 'not-found-or-not-visible' }]);
  });

  it('reports a transient failure with a fixed message and still links the others', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const { port, service } = make([req(1), req(2), req(3)]);
    port.failNext('createRelatesLink', new TransientApiError('secret jira body'));
    const out = await link(service, 'SUP-1,SUP-2,SUP-3');
    expect(out.status).toBe('error');
    expect(out.message).toBe(messageFor('transient'));
    expect(out.linked).toEqual(['SUP-2', 'SUP-3']);
    expect(JSON.stringify(out)).not.toContain('secret');
  });

  it('reports another API failure with a fixed message', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const { port, service } = make([req(1)]);
    port.failNext('createRelatesLink', new ApiError(400, 'body'));
    const out = await link(service, 'SUP-1');
    expect(out).toEqual({ status: 'error', message: messageFor('api-error'), linked: [], rejected: [] });
  });

  it('returns an error with a fixed message when validation reads fail, and links nothing', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const { port, service } = make([req(1)]);
    port.failNext('getRequests', new TransientApiError('secret'));
    const out = await link(service, 'SUP-1');
    expect(out).toEqual({ status: 'error', message: messageFor('transient'), linked: [], rejected: [] });
    expect(port.writeLog).toEqual([]);
  });
});

describe('panel figures after linking (AC-21, AC-22)', () => {
  const NOW = Date.UTC(2026, 11, 15, 10, 0, 0);
  const setup = () => {
    const { port, service } = make([req(1), req(2), req(3)], [{ from: 'ENG-1', to: 'SUP-1', type: 'Relates' }]);
    return { port, service, impact: createImpactService({ port, clock: () => NOW }) };
  };
  const openCount = async (impact: ReturnType<typeof setup>['impact']) => {
    const r = await impact.getPanel('ENG-1');
    if (r.state !== 'ok') throw new Error(`expected ok, got ${r.state}`);
    return r.impact.openCount;
  };

  it('AC-21: the panel counts newly linked requests', async () => {
    const { service, impact } = setup();
    expect(await openCount(impact)).toBe(1);
    await link(service, 'SUP-2,SUP-3');
    expect(await openCount(impact)).toBe(3);
  });

  it('AC-22: a link removed afterwards is no longer counted', async () => {
    const { port, service, impact } = setup();
    await link(service, 'SUP-2,SUP-3');
    const index = port.links.findIndex((l) => l.to === 'SUP-2');
    port.links.splice(index, 1);
    expect(await openCount(impact)).toBe(2);
  });
});

describe('AC-23, AC-32: only the port, only links', () => {
  it('writes nothing except createRelatesLink and leaves the bug priority unchanged', async () => {
    const { port, service } = make([req(1), req(2)]);
    await link(service, 'SUP-1,SUP-2,ENG-1,SUP-99');
    expect(port.writeLog.every((w) => w.method === 'createRelatesLink')).toBe(true);
    expect(port.issues.get('ENG-1')?.priorityName).toBe('Low');
  });

  it('creates the link with the bug first and the request second, through the port', async () => {
    const { port, service } = make([req(1)]);
    await link(service, 'SUP-1');
    expect(port.callLog).toContain('createRelatesLink');
    expect(port.links).toEqual([{ from: 'ENG-1', to: 'SUP-1', type: 'Relates' }]);
  });
});

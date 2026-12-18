import { afterEach, describe, expect, it, vi } from 'vitest';
import { NEEDS_AUTHENTICATION_ERR } from '@forge/api/out/api/errors';
import { InMemoryJiraJsm, type FakeData, type FakeIssue } from '../../src/adapters/fake/jira-jsm-fake';
import { runFindCandidates } from '../../src/actions/find-candidates';
import { runGetDraftContext, type DraftContextDeps } from '../../src/actions/get-draft-context';
import { runLinkRequests, type LinkRequestsDeps } from '../../src/actions/link-requests';
import { messageFor } from '../../src/shared/messages';

const projects: FakeData['projects'] = [
  { key: 'ENG', name: 'Engineering', type: 'software' },
  { key: 'SUP', name: 'Support', type: 'service_desk', serviceDeskId: '1' },
];
const bug: FakeIssue = {
  key: 'ENG-1',
  projectKey: 'ENG',
  summary: 'SSO sign-in fails with a redirect loop',
  priorityName: 'Low',
};
const request: FakeIssue = {
  key: 'SUP-1',
  projectKey: 'SUP',
  summary: 'Login redirect loop for our team',
  description: 'We cannot sign in.',
};
const makePort = (extra: Partial<FakeData> = {}) =>
  new InMemoryJiraJsm({ projects, issues: [bug, request], links: [], ...extra });
const linkDeps = (port: InMemoryJiraJsm): LinkRequestsDeps => ({ createPort: () => port });
const draftDeps = (port: InMemoryJiraJsm): DraftContextDeps => ({ createPort: () => port });

afterEach(() => vi.restoreAllMocks());

function consentError(): Error {
  const err = new Error('needs authentication');
  err.name = NEEDS_AUTHENTICATION_ERR;
  return err;
}

describe('linkRequests handler', () => {
  it('links the named request from top-level inputs and writes only a link', async () => {
    const port = makePort();
    const out = await runLinkRequests({ bugKey: 'ENG-1', requestKeys: 'SUP-1' }, linkDeps(port));
    expect(out.status).toBe('ok');
    expect(out.linked).toEqual(['SUP-1']);
    expect(port.writeLog).toEqual([{ method: 'createRelatesLink', bugKey: 'ENG-1', requestKey: 'SUP-1' }]);
  });

  it('AC-92: links a moved request under its new key and reports it', async () => {
    const port = makePort({ movedKeys: { 'SUP-5': 'SUP-1' } });
    const out = await runLinkRequests({ bugKey: 'ENG-1', requestKeys: 'SUP-5' }, linkDeps(port));
    expect(out.linked).toEqual(['SUP-1']);
    expect(out.moved).toEqual([{ from: 'SUP-5', to: 'SUP-1' }]);
    expect(out.message).toContain('SUP-5 moved to SUP-1');
  });

  it('reads nested inputs', async () => {
    const port = makePort();
    const out = await runLinkRequests({ inputs: { bugKey: 'ENG-1', requestKeys: 'SUP-1' } }, linkDeps(port));
    expect(out.linked).toEqual(['SUP-1']);
  });

  it('returns invalid-input without building a port when the bug key or request keys are missing', async () => {
    const createPort = vi.fn();
    const noBug = await runLinkRequests({ requestKeys: 'SUP-1' }, { createPort });
    const noKeys = await runLinkRequests({ bugKey: 'ENG-1' }, { createPort });
    for (const out of [noBug, noKeys]) {
      expect(out).toEqual({ status: 'invalid-input', message: messageFor('invalid-input'), linked: [], rejected: [], moved: [] });
    }
    expect(createPort).not.toHaveBeenCalled();
  });

  it('AC-42: reports that Jira Service Management is required and writes nothing', async () => {
    const port = makePort({ jsmAvailable: false });
    const out = await runLinkRequests({ bugKey: 'ENG-1', requestKeys: 'SUP-1' }, linkDeps(port));
    expect(out.status).toBe('jsm-missing');
    expect(out.message).toBe('ChurnShield needs Jira Service Management, and your account needs access to it.');
    expect(port.writeLog).toEqual([]);
  });

  it('never throws: an exception with an email becomes a fixed error that is not logged or returned', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const out = await runLinkRequests(
      { bugKey: 'ENG-1', requestKeys: 'SUP-1' },
      {
        createPort: () => {
          throw new Error('boom for customer@example.com');
        },
      },
    );
    expect(out).toEqual({ status: 'error', message: messageFor('unexpected'), linked: [], rejected: [], moved: [] });
    expect(JSON.stringify(out)).not.toContain('example.com');
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0]?.[0])).not.toContain('example.com');
  });
});

describe('getDraftContext handler', () => {
  it('returns the allowlisted fields from top-level inputs', async () => {
    const out = await runGetDraftContext({ bugKey: 'ENG-1' }, draftDeps(makePort()));
    expect(out).toMatchObject({ summary: 'SSO sign-in fails with a redirect loop' });
    expect(Object.keys(out).sort()).toEqual(
      ['fixVersions', 'resolution', 'status', 'statusCategory', 'summary', 'updated'].sort(),
    );
  });

  it('falls back to the issue key from the context', async () => {
    const out = await runGetDraftContext({ context: { jira: { issueKey: 'ENG-1' } } }, draftDeps(makePort()));
    expect(out).toHaveProperty('summary');
  });

  it('returns invalid-input without building a port when there is no bug key', async () => {
    const createPort = vi.fn();
    const out = await runGetDraftContext({}, { createPort });
    expect(out).toEqual({ error: messageFor('invalid-input') });
    expect(createPort).not.toHaveBeenCalled();
  });

  it('AC-42: reports that Jira Service Management is required', async () => {
    const out = await runGetDraftContext({ bugKey: 'ENG-1' }, draftDeps(makePort({ jsmAvailable: false })));
    expect(out).toEqual({ error: 'ChurnShield needs Jira Service Management, and your account needs access to it.' });
  });

  it('never throws: an exception with an email becomes a fixed error that is not logged or returned', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const out = await runGetDraftContext(
      { bugKey: 'ENG-1' },
      {
        createPort: () => {
          throw new Error('boom for customer@example.com');
        },
      },
    );
    expect(out).toEqual({ error: messageFor('unexpected') });
    expect(JSON.stringify(out)).not.toContain('example.com');
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0]?.[0])).not.toContain('example.com');
  });
});

describe('write behaviour of the action set', () => {
  it('AC-17: finding candidates and reading draft context create no link or other write', async () => {
    const port = makePort();
    const found = await runFindCandidates({ bugKey: 'ENG-1', searchTerms: 'login' }, { createPort: () => port });
    expect(found.candidates.map((c) => c.key)).toEqual(['SUP-1']);
    await runGetDraftContext({ bugKey: 'ENG-1' }, draftDeps(port));
    expect(port.writeLog).toEqual([]);
  });

  it('AC-27: after linking, the write log holds only createRelatesLink entries', async () => {
    const port = makePort();
    await runFindCandidates({ bugKey: 'ENG-1' }, { createPort: () => port });
    await runLinkRequests({ bugKey: 'ENG-1', requestKeys: 'SUP-1, SUP-1, SUP-99' }, linkDeps(port));
    await runGetDraftContext({ bugKey: 'ENG-1' }, draftDeps(port));
    expect(port.writeLog.length).toBeGreaterThan(0);
    expect(port.writeLog.every((w) => w.method === 'createRelatesLink')).toBe(true);
  });
});

describe('link and draft actions consent pass-through', () => {
  it('AC-66: linkRequests rethrows the consent error unchanged and does not log it', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = consentError();
    const deps: LinkRequestsDeps = {
      createPort: () => {
        throw err;
      },
    };
    await expect(runLinkRequests({ bugKey: 'ENG-1', requestKeys: 'SUP-1' }, deps)).rejects.toBe(err);
    expect(log).not.toHaveBeenCalled();
  });

  it('AC-66: getDraftContext rethrows the consent error unchanged and does not log it', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = consentError();
    const deps: DraftContextDeps = {
      createPort: () => {
        throw err;
      },
    };
    await expect(runGetDraftContext({ bugKey: 'ENG-1' }, deps)).rejects.toBe(err);
    expect(log).not.toHaveBeenCalled();
  });

  it('RC-01: any other error still returns the fixed message from both actions', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const failing = {
      createPort: () => {
        throw new Error('NEEDS_AUTHENTICATION_ERR');
      },
    };
    expect(await runLinkRequests({ bugKey: 'ENG-1', requestKeys: 'SUP-1' }, failing)).toEqual({
      status: 'error',
      message: messageFor('unexpected'),
      linked: [],
      rejected: [],
      moved: [],
    });
    expect(await runGetDraftContext({ bugKey: 'ENG-1' }, failing)).toEqual({ error: messageFor('unexpected') });
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { NEEDS_AUTHENTICATION_ERR } from '@forge/api/out/api/errors';
import { InMemoryJiraJsm, type FakeData, type FakeIssue } from '../../src/adapters/fake/jira-jsm-fake';
import { runFindCandidates, type FindCandidatesDeps } from '../../src/actions/find-candidates';
import { readActionInput } from '../../src/actions/payload';
import { ApiError } from '../../src/ports/jira-jsm';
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
const depsWith = (port: InMemoryJiraJsm): FindCandidatesDeps => ({ createPort: () => port });

afterEach(() => vi.restoreAllMocks());

function consentError(): Error {
  const err = new Error('needs authentication');
  err.name = NEEDS_AUTHENTICATION_ERR;
  return err;
}

describe('readActionInput', () => {
  it('reads top-level inputs', () => {
    expect(readActionInput({ bugKey: 'ENG-1', searchTerms: 'login' })).toEqual({
      bugKey: 'ENG-1',
      searchTerms: 'login',
    });
  });
  it('reads nested inputs', () => {
    expect(readActionInput({ inputs: { bugKey: 'ENG-1', searchTerms: 'sso' } })).toEqual({
      bugKey: 'ENG-1',
      searchTerms: 'sso',
    });
  });
  it('prefers top-level values over nested ones', () => {
    expect(readActionInput({ bugKey: 'ENG-1', inputs: { bugKey: 'ENG-2' } }).bugKey).toBe('ENG-1');
  });
  it('falls back to the issue key from the context only when no bug key is given', () => {
    expect(readActionInput({ context: { jira: { issueKey: 'ENG-3' } } }).bugKey).toBe('ENG-3');
    expect(readActionInput({ bugKey: '', context: { jira: { issueKey: 'ENG-3' } } }).bugKey).toBe('ENG-3');
    expect(readActionInput({ bugKey: 'bad key', context: { jira: { issueKey: 'ENG-3' } } }).bugKey).toBeUndefined();
  });
  it('drops values that are not valid issue keys or not strings', () => {
    expect(readActionInput({ bugKey: 'ENG-1" OR 1=1' }).bugKey).toBeUndefined();
    expect(readActionInput({ bugKey: 42, searchTerms: { a: 1 } })).toEqual({});
    expect(readActionInput(null)).toEqual({});
    expect(readActionInput('text')).toEqual({});
  });
});

describe('findCandidates handler', () => {
  it('finds candidates from top-level inputs', async () => {
    const out = await runFindCandidates({ bugKey: 'ENG-1', searchTerms: 'login, redirect' }, depsWith(makePort()));
    expect(out.status).toBe('ok');
    expect(out.candidates.map((c) => c.key)).toEqual(['SUP-1']);
  });
  it('finds candidates from nested inputs', async () => {
    const out = await runFindCandidates({ inputs: { bugKey: 'ENG-1' } }, depsWith(makePort()));
    expect(out.status).toBe('ok');
    expect(out.candidates.map((c) => c.key)).toEqual(['SUP-1']);
  });
  it('uses the issue key from the context when no bug key is given', async () => {
    const out = await runFindCandidates({ context: { jira: { issueKey: 'ENG-1' } } }, depsWith(makePort()));
    expect(out.status).toBe('ok');
    expect(out.bug?.key).toBe('ENG-1');
  });
  it('returns invalid-input without building a port when there is no bug key', async () => {
    const createPort = vi.fn();
    const out = await runFindCandidates({}, { createPort });
    expect(out).toEqual({ status: 'invalid-input', message: messageFor('invalid-input'), candidates: [] });
    expect(createPort).not.toHaveBeenCalled();
  });
  it('AC-42: reports that Jira Service Management is required', async () => {
    const out = await runFindCandidates({ bugKey: 'ENG-1' }, depsWith(makePort({ jsmAvailable: false })));
    expect(out.status).toBe('jsm-missing');
    expect(out.message).toBe('ChurnShield needs Jira Service Management, and your account needs access to it.');
  });
  it('never throws: an exception with an email becomes a fixed error that is not logged or returned', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const deps: FindCandidatesDeps = {
      createPort: () => {
        throw new Error('boom for customer@example.com');
      },
    };
    const out = await runFindCandidates({ bugKey: 'ENG-1' }, deps);
    expect(out).toEqual({ status: 'error', message: messageFor('unexpected'), candidates: [] });
    expect(JSON.stringify(out)).not.toContain('example.com');
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0]?.[0])).not.toContain('example.com');
  });
  it('turns an exception thrown by the port into a fixed error', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const port = makePort();
    vi.spyOn(port, 'getJsmStatus').mockRejectedValue(new Error('customer@example.com'));
    const out = await runFindCandidates({ bugKey: 'ENG-1' }, depsWith(port));
    expect(out.status).toBe('error');
    expect(JSON.stringify(out)).not.toContain('example.com');
  });
});

describe('findCandidates consent pass-through', () => {
  it('AC-66: rethrows the consent error from the adapter factory unchanged and does not log it', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = consentError();
    const deps: FindCandidatesDeps = {
      createPort: () => {
        throw err;
      },
    };
    await expect(runFindCandidates({ bugKey: 'ENG-1' }, deps)).rejects.toBe(err);
    expect(log).not.toHaveBeenCalled();
  });

  it('RC-01: any other error still returns the fixed message', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const port = makePort();
    port.failNext('getBug', new Error('NEEDS_AUTHENTICATION_ERR'));
    const out = await runFindCandidates({ bugKey: 'ENG-1' }, depsWith(port));
    expect(out).toEqual({ status: 'error', message: messageFor('unexpected'), candidates: [] });
  });
});

describe('findCandidates with a rejected service project', () => {
  const twoDesks: FakeData['projects'] = [
    ...projects,
    { key: 'PRT', name: 'Portal only', type: 'service_desk', serviceDeskId: '2' },
  ];

  it('AC-86: returns candidates from the other projects and lists the rejected one', async () => {
    const port = makePort({ projects: twoDesks, searchRejectedProjectKeys: ['PRT'] });
    const out = await runFindCandidates({ bugKey: 'ENG-1', searchTerms: 'login' }, depsWith(port));
    expect(out.status).toBe('ok');
    expect(out.candidates.map((c) => c.key)).toEqual(['SUP-1']);
    expect(out.searched?.skippedServiceProjects).toEqual(['PRT']);
    expect(out.searched?.serviceProjects).toEqual(['SUP']);
  });

  it('AC-87: returns ok with no candidates and no error when every project is rejected', async () => {
    const port = makePort({ projects: twoDesks, searchRejectedProjectKeys: ['SUP', 'PRT'] });
    const out = await runFindCandidates({ bugKey: 'ENG-1' }, depsWith(port));
    expect(out.status).toBe('ok');
    expect(out.candidates).toEqual([]);
    expect(out.searched?.skippedServiceProjects).toEqual(['PRT', 'SUP']);
  });

  it('AC-66: the consent error still passes through during the per-project retry', async () => {
    const port = makePort({ projects: twoDesks });
    const err = consentError();
    port.failNext('searchRequests', new ApiError(400, 'rejected'));
    port.failNext('searchRequests', err);
    await expect(runFindCandidates({ bugKey: 'ENG-1' }, depsWith(port))).rejects.toBe(err);
  });
});

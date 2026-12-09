import { describe, expect, it } from 'vitest';
import { InMemoryJiraJsm } from '../../src/adapters/fake/jira-jsm-fake';
import { ApiError, NotVisibleError, TransientApiError } from '../../src/ports/jira-jsm';
import { runJiraJsmContract } from './jira-jsm.contract';
import { BUG_KEY, SCENARIOS, type ScenarioName } from './scenarios';

const make = (name: ScenarioName) => new InMemoryJiraJsm(structuredClone(SCENARIOS[name]));

runJiraJsmContract('in-memory fake', make);

describe('in-memory fake specifics', () => {
  it('records a write when a link is created', async () => {
    const fake = new InMemoryJiraJsm({
      projects: SCENARIOS['three-linked'].projects,
      issues: [...SCENARIOS['three-linked'].issues, { key: 'SUP-9', projectKey: 'SUP', summary: 'Extra' }],
      links: SCENARIOS['three-linked'].links,
    });
    await fake.createRelatesLink(BUG_KEY, 'SUP-9');
    expect(fake.writeLog).toEqual([{ method: 'createRelatesLink', bugKey: BUG_KEY, requestKey: 'SUP-9' }]);
    expect((await fake.getBug(BUG_KEY)).linkedIssueKeys).toContain('SUP-9');
  });

  it('failNext makes the next call throw once', async () => {
    const fake = make('three-linked');
    fake.failNext('getBug', new TransientApiError());
    await expect(fake.getBug(BUG_KEY)).rejects.toBeInstanceOf(TransientApiError);
    await expect(fake.getBug(BUG_KEY)).resolves.toBeTruthy();
    fake.failNext('getSla', new ApiError(400));
    await expect(fake.getSla('SUP-1')).rejects.toBeInstanceOf(ApiError);
  });

  it('searchRequests matches word prefixes, excludes the bug, linked and done requests, and sorts newest first', async () => {
    const fake = new InMemoryJiraJsm({
      projects: SCENARIOS['three-linked'].projects,
      issues: [
        { key: 'ENG-1', projectKey: 'ENG', summary: 'Sign-in fails' },
        { key: 'SUP-1', projectKey: 'SUP', summary: 'Login loop', created: '2026-12-14T00:00:00Z' },
        { key: 'SUP-2', projectKey: 'SUP', summary: 'Stuck signing in', created: '2026-12-15T00:00:00Z' },
        { key: 'SUP-3', projectKey: 'SUP', summary: 'Signing in again', statusCategory: 'done' },
        { key: 'SUP-4', projectKey: 'SUP', summary: 'Signing in linked' },
        { key: 'SUP-5', projectKey: 'SUP', summary: 'Signing in too old', created: '2026-01-01T00:00:00Z' },
        { key: 'SUP-6', projectKey: 'SUP', summary: 'Signing in hidden' },
      ],
      links: [{ from: 'ENG-1', to: 'SUP-4', type: 'Relates' }],
      invisibleKeys: ['SUP-6'],
    });
    const out = await fake.searchRequests({
      projectKeys: ['SUP'], createdWithinDays: 90, terms: ['sign', 'login'], notLinkedTo: 'ENG-1', limit: 20,
    });
    expect(out.map((c) => c.key)).toEqual(['SUP-2', 'SUP-1']);
    const limited = await fake.searchRequests({
      projectKeys: ['SUP'], createdWithinDays: 90, terms: [], notLinkedTo: 'ENG-1', limit: 1,
    });
    expect(limited).toHaveLength(1);
  });

  it('createRelatesLink throws NotVisibleError for an unknown request', async () => {
    await expect(make('three-linked').createRelatesLink(BUG_KEY, 'SUP-404')).rejects.toBeInstanceOf(NotVisibleError);
  });
});

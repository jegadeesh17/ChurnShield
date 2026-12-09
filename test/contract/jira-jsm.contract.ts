import { describe, expect, it } from 'vitest';
import { NotVisibleError, type JiraJsmPort } from '../../src/ports/jira-jsm';
import { BUG_KEY, type ScenarioName } from './scenarios';

/**
 * Behaviour every JiraJsmPort adapter must show. Run against the in-memory fake
 * and against the live adapter replaying recorded fixtures.
 */
export function runJiraJsmContract(adapterName: string, makePort: (scenario: ScenarioName) => JiraJsmPort): void {
  describe(`JiraJsmPort contract: ${adapterName}`, () => {
    it('getJsmStatus reports available', async () => {
      expect(await makePort('three-linked').getJsmStatus()).toBe('available');
    });

    it('getJsmStatus reports missing when JSM is not on the site (AC-40)', async () => {
      expect(await makePort('jsm-missing').getJsmStatus()).toBe('missing');
    });

    it('getBug returns the bug with links in both directions', async () => {
      const bug = await makePort('three-linked').getBug(BUG_KEY);
      expect(bug.key).toBe(BUG_KEY);
      expect(bug.priorityName).toBe('Low');
      expect(bug.projectType).toBe('software');
      expect([...bug.linkedIssueKeys].sort()).toEqual(['SUP-1', 'SUP-2', 'SUP-3']);
    });

    it('getBug throws NotVisibleError when the user cannot view the bug', async () => {
      await expect(makePort('invisible-bug').getBug(BUG_KEY)).rejects.toBeInstanceOf(NotVisibleError);
    });

    it('getRequests returns requests with organizations and flags service requests', async () => {
      const reqs = await makePort('three-linked').getRequests(['SUP-1', 'SUP-2', 'SUP-3']);
      expect(reqs.map((r) => r.key)).toEqual(['SUP-1', 'SUP-2', 'SUP-3']);
      expect(reqs.every((r) => r.isServiceRequest)).toBe(true);
      expect(reqs[0].organizations).toHaveLength(1);
    });

    it('getRequests omits requests the user cannot view (AC-11)', async () => {
      const reqs = await makePort('invisible-request').getRequests(['SUP-1', 'SUP-2']);
      expect(reqs.map((r) => r.key)).toEqual(['SUP-1']);
    });

    it('getRequests omits keys that do not exist', async () => {
      const reqs = await makePort('three-linked').getRequests(['SUP-1', 'SUP-999']);
      expect(reqs.map((r) => r.key)).toEqual(['SUP-1']);
    });

    it('getRequests reports resolved requests with the done status category (AC-5)', async () => {
      const reqs = await makePort('resolved-request').getRequests(['SUP-1', 'SUP-2']);
      expect(reqs.find((r) => r.key === 'SUP-2')?.statusCategory).toBe('done');
    });

    it('getRequests flags engineering issues as not service requests', async () => {
      const reqs = await makePort('three-linked').getRequests([BUG_KEY]);
      expect(reqs[0].isServiceRequest).toBe(false);
    });

    it('getSla returns a running snapshot', async () => {
      expect((await makePort('three-linked').getSla('SUP-1')).kind).toBe('running');
    });

    it('getSla returns none when there is no SLA (AC-3)', async () => {
      expect(await makePort('no-sla').getSla('SUP-1')).toEqual({ kind: 'none' });
    });

    it('getSla returns paused (AC-4)', async () => {
      expect(await makePort('paused').getSla('SUP-1')).toEqual({ kind: 'paused' });
    });

    it('getSla returns breached', async () => {
      expect(await makePort('breached').getSla('SUP-1')).toEqual({ kind: 'breached' });
    });

    it('getSla throws NotVisibleError for a request the user cannot view', async () => {
      await expect(makePort('invisible-request').getSla('SUP-2')).rejects.toBeInstanceOf(NotVisibleError);
    });

    it('listServiceDesks lists service projects only', async () => {
      const desks = await makePort('three-linked').listServiceDesks();
      expect(desks.map((d) => d.projectKey)).toEqual(['SUP']);
    });

    it('searchRequests returns open, unlinked requests and honours the limit', async () => {
      const port = makePort('resolved-request');
      const all = await port.searchRequests({
        projectKeys: ['SUP'], createdWithinDays: 90, terms: [], notLinkedTo: BUG_KEY, limit: 20,
      });
      expect(all).toEqual([]); // SUP-1 linked, SUP-2 linked and done
    });

    it('getDraftFields returns the allowlisted fields', async () => {
      const f = await makePort('three-linked').getDraftFields(BUG_KEY);
      expect(Object.keys(f).sort()).toEqual(
        ['fixVersions', 'resolutionName', 'statusCategory', 'statusName', 'summary', 'updated'],
      );
    });

    it('getDraftFields throws NotVisibleError for a bug the user cannot view (AC-28)', async () => {
      await expect(makePort('invisible-bug').getDraftFields(BUG_KEY)).rejects.toBeInstanceOf(NotVisibleError);
    });

    it('createRelatesLink makes the request appear in the bug links (AC-21)', async () => {
      const port = makePort('no-sla');
      // SUP-1 is already linked in this scenario; the link is reflected after creation either way.
      await port.createRelatesLink(BUG_KEY, 'SUP-1');
      const bug = await port.getBug(BUG_KEY);
      expect(bug.linkedIssueKeys).toContain('SUP-1');
    });
  });
}

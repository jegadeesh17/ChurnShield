import type { FakeData, FakeIssue } from '../../src/adapters/fake/jira-jsm-fake';

export type ScenarioName =
  | 'three-linked'
  | 'invisible-request'
  | 'resolved-request'
  | 'no-sla'
  | 'paused'
  | 'breached'
  | 'invisible-bug'
  | 'jsm-missing';

export const BUG_KEY = 'ENG-1';

const projects: FakeData['projects'] = [
  { key: 'ENG', name: 'Engineering', type: 'software' },
  { key: 'SUP', name: 'Support', type: 'service_desk', serviceDeskId: '1' },
];

const request = (n: number, extra: Partial<FakeIssue> = {}): FakeIssue => ({
  key: `SUP-${n}`,
  projectKey: 'SUP',
  summary: `Customer problem ${n}`,
  organizations: [{ id: `org-${n}`, name: `Fixture Org ${n}` }],
  reporterDisplayName: `Fixture Reporter ${n}`,
  ...extra,
});

const bug: FakeIssue = { key: BUG_KEY, projectKey: 'ENG', summary: 'Sign-in fails', priorityName: 'Low' };

const linkAll = (...nums: number[]) => nums.map((n) => ({ from: BUG_KEY, to: `SUP-${n}`, type: 'Relates' }));

/** Plain-data scenarios. The fake is built from these; the live adapter replays recorded fixtures with the same shape. */
export const SCENARIOS: Record<ScenarioName, FakeData> = {
  'three-linked': {
    projects,
    issues: [bug, request(1, { sla: { kind: 'running', breachAtMs: 1 } }), request(2), request(3)],
    links: linkAll(1, 2, 3),
  },
  'invisible-request': {
    projects,
    issues: [bug, request(1), request(2)],
    links: linkAll(1, 2),
    invisibleKeys: ['SUP-2'],
  },
  'resolved-request': {
    projects,
    issues: [bug, request(1), request(2, { statusCategory: 'done', statusName: 'Done' })],
    links: linkAll(1, 2),
  },
  'no-sla': { projects, issues: [bug, request(1, { sla: { kind: 'none' } })], links: linkAll(1) },
  paused: { projects, issues: [bug, request(1, { sla: { kind: 'paused' } })], links: linkAll(1) },
  breached: { projects, issues: [bug, request(1, { sla: { kind: 'breached' } })], links: linkAll(1) },
  'invisible-bug': { projects, issues: [bug], invisibleKeys: [BUG_KEY] },
  'jsm-missing': { jsmAvailable: false, projects: [projects[0]], issues: [bug] },
};

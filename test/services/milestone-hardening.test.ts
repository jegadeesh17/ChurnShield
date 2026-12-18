import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runLinkRequests } from '../../src/actions/link-requests';
import { toAdminViewModel } from '../../src/frontend/admin-view-model';
import { getImpact } from '../../src/resolvers/panel';
import { removeStep, seedStep } from '../../src/resolvers/admin';
import { DATASET } from '../../src/services/seeder/dataset';
import {
  REQUIRES_JSM,
  SEED_BUSY,
  SEED_MARKERS_REJECTED,
  SEED_REMOVED,
  seedOrganizationExists,
  seedProjectNotVisible,
} from '../../src/shared/messages';
import { MemoryStore, SEED_LOCK_KEY } from '../../src/storage/kv';
import {
  ADMIN_CONTEXT,
  MOVED_OLD_KEY,
  NOW,
  PLANTED_IDS,
  PRE_EXISTING_BUG,
  PRE_EXISTING_REQUEST,
  TARGET,
  adminDepsFor,
  findDepsFor,
  findHiddenMatches,
  linkDepsFor,
  linkRequests,
  loadDemo,
  makeSite,
  okPanel,
  panelDepsFor,
  panelOf,
  removeDemo,
  seededKeys,
  statusOf,
} from './demo-story-flow';

const HOUR = 3_600_000;
const WHY_CRITICAL_ALL_ON_TRACK =
  'Why Critical: 5 open requests\u00a0×\u00a01 + 4 organizations\u00a0×\u00a02 = 13 (Critical is 12 or more).';
const MISMATCH_LOW = 'Jira priority Low suggests Low impact; customer impact is Critical.';
const PRE_EXISTING_LINK = { from: PRE_EXISTING_BUG, to: PRE_EXISTING_REQUEST, type: 'Relates' };

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

/** Loads the demo data, then links the five planted matches, the last of them under the key it had before it moved. */
async function loadedAndLinked() {
  const fake = makeSite();
  const deps = adminDepsFor(fake);
  await loadDemo(deps);
  const keys = seededKeys(fake);
  fake.movedKeys.set(MOVED_OLD_KEY, keys.U5);
  const out = await linkRequests(
    keys.bug,
    [keys.U1, keys.U2, keys.U3, keys.U4, MOVED_OLD_KEY],
    linkDepsFor(fake),
  );
  return { fake, deps, keys, out };
}

describe('journey 5 and 7: load, find, link, panel and remove through the resolvers and actions', () => {
  it('AC-34, AC-38: a fresh load creates the bug and eight requests, links nothing, and the panel is empty with no mismatch', async () => {
    const fake = makeSite();
    const deps = adminDepsFor(fake);
    const progress = await loadDemo(deps);
    expect(progress.outcome).toBe('success');

    const keys = seededKeys(fake);
    expect(fake.issues.get(keys.bug)?.priorityName).toBe('Low');
    expect([...fake.issues.values()].filter((i) => i.projectKey === 'ITS')).toHaveLength(9);
    expect(fake.links).toEqual([PRE_EXISTING_LINK]);

    const panel = okPanel((await panelOf(keys.bug, panelDepsFor(fake))).view);
    expect(panel.empty).toEqual({ title: 'No linked customer requests', detail: null });
    expect(panel.openCountText).toBe('0');
    expect(panel.impactLevel).toBe('None');
    expect(panel.priorityText).toBe('Low');
    expect(panel.showMismatch).toBe(false);
    expect(panel.whyText).toBeNull();
  });

  it('AC-60, AC-14, AC-17: find-candidates returns the five planted matches, names no organization, and creates no link', async () => {
    const fake = makeSite();
    await loadDemo(adminDepsFor(fake));
    const keys = seededKeys(fake);

    const out = await findHiddenMatches(keys.bug, findDepsFor(fake));
    expect(out.status).toBe('ok');
    const found = out.candidates.map((c) => c.key);
    for (const id of PLANTED_IDS) expect(found).toContain(keys[id]);
    expect(found).not.toContain(keys.bug);
    expect(out.searched?.serviceProjects).toEqual(['ITS']);
    expect(JSON.stringify(out)).not.toContain('[demo]');
    expect(fake.links).toEqual([PRE_EXISTING_LINK]);
  });

  it('AC-89, AC-91: the bug summary the agent receives has its customer name, email address and phone number redacted', async () => {
    const fake = makeSite();
    await loadDemo(adminDepsFor(fake));
    const keys = seededKeys(fake);
    const issue = fake.issues.get(keys.bug);
    if (!issue) throw new Error('seeded bug is missing');
    issue.summary = 'Login fails for Umbrella Logistics [demo], ask jane.doe@example.com or +1 (555) 123-4567';

    const out = await findHiddenMatches(keys.bug, findDepsFor(fake));
    expect(out.bug?.summary).toBe('Login fails for [redacted], ask [redacted] or [redacted]');
  });

  it('AC-57, AC-62, AC-65, AC-92: linking the five matches, one of them by a key it moved from, makes the panel Critical with the exact explanation', async () => {
    const { fake, keys, out } = await loadedAndLinked();
    expect(out.status).toBe('ok');
    expect(out.linked).toEqual([keys.U1, keys.U2, keys.U3, keys.U4, keys.U5]);
    expect(out.rejected).toEqual([]);
    expect(out.moved).toEqual([{ from: MOVED_OLD_KEY, to: keys.U5 }]);
    expect(out.message).toContain(`${MOVED_OLD_KEY} moved to ${keys.U5}`);

    const panel = okPanel((await panelOf(keys.bug, panelDepsFor(fake))).view);
    expect(panel.openCountText).toBe('5');
    expect(panel.organizations.map((o) => o.name)).toEqual([
      'Acme Analytics [demo]',
      'Globex Retail [demo]',
      'Initech Health [demo]',
      'Umbrella Logistics [demo]',
    ]);
    expect(panel.organizationCountText).toBe('4');
    expect(panel.noOrganizationText).toBe('No organization: 1');
    expect(panel.impactLevel).toBe('Critical');
    expect(panel.showMismatch).toBe(true);
    expect(panel.mismatchText).toBe('Priority mismatch');
    expect(panel.whyText).toBe(WHY_CRITICAL_ALL_ON_TRACK);
    expect(panel.mismatchLine).toBe(MISMATCH_LOW);
    expect(panel.empty).toBeNull();
  });

  it('AC-59, AC-36: removing the demo data deletes the bug, the requests, the organizations and the links to them, and nothing else', async () => {
    const { fake, deps, keys } = await loadedAndLinked();
    const unrelated = JSON.stringify([fake.issues.get(PRE_EXISTING_REQUEST), fake.issues.get(PRE_EXISTING_BUG)]);

    const progress = await removeDemo(deps);
    expect(progress.done).toBe(true);
    expect(progress.outcome).toBe('success');
    expect(progress.message).toBe(SEED_REMOVED);

    for (const item of DATASET) expect(fake.issues.has(keys[item.id] ?? '')).toBe(false);
    expect(JSON.stringify([fake.issues.get(PRE_EXISTING_REQUEST), fake.issues.get(PRE_EXISTING_BUG)])).toBe(unrelated);
    expect(fake.links).toEqual([PRE_EXISTING_LINK]);
    expect(fake.organizations.size).toBe(0);
    expect((await statusOf(deps)).state).toBe('none');

    const after = await panelOf(keys.bug, panelDepsFor(fake));
    expect(after.result.state).toBe('not-visible');
  });

  it('AC-62, AC-64: one linked request gives the singular explanation at Low, with the range that stops below Medium', async () => {
    const fake = makeSite();
    const deps = adminDepsFor(fake);
    await loadDemo(deps);
    const keys = seededKeys(fake);
    const out = await linkRequests(keys.bug, [keys.U1], linkDepsFor(fake));
    expect(out.linked).toEqual([keys.U1]);

    const panel = okPanel((await panelOf(keys.bug, panelDepsFor(fake))).view);
    expect(panel.openCountText).toBe('1');
    expect(panel.impactLevel).toBe('Low');
    expect(panel.showMismatch).toBe(false);
    expect(panel.whyText).toBe('Why Low: 1 open request\u00a0×\u00a01 + 1 organization\u00a0×\u00a02 = 3 (Low is 1 to 3).');
  });

  it('AC-11, AC-74, AC-62: a planted request whose SLA the viewer cannot see stays counted, is labelled, and the explanation still adds up', async () => {
    const fake = makeSite();
    const deps = adminDepsFor(fake);
    await loadDemo(deps);
    const keys = seededKeys(fake);
    for (const id of PLANTED_IDS) {
      const issue = fake.issues.get(keys[id]);
      if (!issue) throw new Error(`no planted request ${id}`);
      issue.sla = { kind: 'running', breachAtMs: NOW + HOUR };
    }
    fake.slaInvisibleKeys.add(keys.U3);
    await linkRequests(keys.bug, PLANTED_IDS.map((id) => keys[id]), linkDepsFor(fake));

    const panel = okPanel((await panelOf(keys.bug, panelDepsFor(fake))).view);
    expect(panel.openCountText).toBe('5');
    expect(panel.nearBreachText).toBe('4');
    expect(panel.breachedText).toBe('0');
    expect(panel.unavailableSlaText).toBe('SLA not visible to you: 1 request (no SLA points counted).');
    expect(panel.organizationCountText).toBe('4');
    expect(panel.impactLevel).toBe('Critical');
    expect(panel.whyText).toBe(
      'Why Critical: 5 open requests\u00a0×\u00a01 + 4 near-breach SLAs\u00a0×\u00a02 + 4 organizations\u00a0×\u00a02 = 21 (Critical is 12 or more).',
    );
    const labels = Object.fromEntries(panel.rows.map((r) => [r.key, r.slaLabel]));
    expect(labels[keys.U3]).toBe('SLA not visible to you');
    expect(labels[keys.U1]).toBe('near breach');
  });

  it('AC-73, AC-69, AC-71: on a site with translated priority names the sample bug takes id 4, and the mismatch shows after linking', async () => {
    const fake = makeSite();
    fake.priorities = [
      { id: '1', name: 'Höchste' },
      { id: '2', name: 'Hoch' },
      { id: '3', name: 'Mittel' },
      { id: '4', name: 'Niedrig' },
      { id: '5', name: 'Niedrigste' },
    ];
    const createBug = vi.spyOn(fake, 'createBug');
    const deps = adminDepsFor(fake);
    await loadDemo(deps);

    expect(createBug.mock.calls[0]?.[0].priority).toEqual({ id: '4', name: 'Niedrig' });
    expect(fake.callLog.some((c) => c.startsWith('setPriority'))).toBe(false);
    const status = await statusOf(deps);
    expect(status.bugPriority).toEqual({ name: 'Niedrig', lowEquivalent: true });
    const admin = toAdminViewModel({ status, busy: false, serviceDeskId: null, engineeringProjectKey: null });
    expect(admin.createdLines).toContain('Sample bug priority: Niedrig');
    expect(admin.priorityWarningText).toBeNull();

    const keys = seededKeys(fake);
    const before = okPanel((await panelOf(keys.bug, panelDepsFor(fake))).view);
    expect(before.priorityText).toBe('Niedrig');
    expect(before.empty?.title).toBe('No linked customer requests');
    expect(before.showMismatch).toBe(false);

    await linkRequests(keys.bug, PLANTED_IDS.map((id) => keys[id]), linkDepsFor(fake));
    const after = okPanel((await panelOf(keys.bug, panelDepsFor(fake))).view);
    expect(after.priorityText).toBe('Niedrig');
    expect(after.priorityNote).toBeNull();
    expect(after.impactLevel).toBe('Critical');
    expect(after.showMismatch).toBe(true);
    expect(after.whyText).toBe(WHY_CRITICAL_ALL_ON_TRACK);
    expect(after.mismatchLine).toBe('Jira priority Niedrig suggests Low impact; customer impact is Critical.');
  });

  it('AC-79, AC-37: two load steps started together leave one running and one refused as busy, and the load then finishes without duplicates', async () => {
    const fake = makeSite();
    const store = new MemoryStore();
    const deps = adminDepsFor(fake, store);
    const request = { context: ADMIN_CONTEXT, payload: TARGET };

    const [a, b] = await Promise.all([seedStep(request, deps), seedStep(request, deps)]);
    const steps = [a, b].map((r) => {
      if (!r.ok) throw new Error(`step refused with ${r.code}`);
      return r.data;
    });
    const refused = steps.filter((p) => p.outcome === 'refused');
    expect(refused).toHaveLength(1);
    expect(refused[0]?.message).toBe(SEED_BUSY);
    expect(steps.filter((p) => p.outcome !== 'refused')).toHaveLength(1);
    expect(await store.get(SEED_LOCK_KEY)).toBeUndefined();

    const finished = await loadDemo(deps);
    expect(finished.outcome).toBe('success');
    expect(fake.callLog.filter((c) => c === 'createBug')).toHaveLength(1);
    expect([...fake.issues.values()].filter((i) => i.projectKey === 'ITS')).toHaveLength(9);
  });

  it('AC-40, AC-41, AC-42: on a site without Jira Service Management the panel, the demo data page and the agent each say what is needed', async () => {
    const fake = makeSite({ jsmAvailable: false });
    const deps = adminDepsFor(fake);

    const panel = await panelOf(PRE_EXISTING_BUG, panelDepsFor(fake));
    expect(panel.view).toMatchObject({ kind: 'info', message: REQUIRES_JSM });

    const admin = toAdminViewModel({
      status: await statusOf(deps),
      busy: false,
      serviceDeskId: null,
      engineeringProjectKey: null,
    });
    expect(admin.loadEnabled).toBe(false);
    expect(admin.blockedText).toContain(REQUIRES_JSM);

    const out = await findHiddenMatches(PRE_EXISTING_BUG, findDepsFor(fake));
    expect(out.status).toBe('jsm-missing');
    expect(out.message).toBe(REQUIRES_JSM);
    expect(out.candidates).toEqual([]);
  });

  it('AC-35, RC-03: a second load after a finished one reports the data is already present and creates nothing', async () => {
    const fake = makeSite();
    const deps = adminDepsFor(fake);
    await loadDemo(deps);
    const writesBefore = fake.writeLog.length;
    const again = await loadDemo(deps);
    expect(again.message).toBe('Demo data is already present.');
    expect(fake.writeLog).toHaveLength(writesBefore);
  });
});

describe('invalid input on each journey is refused without changing the site', () => {
  it('a load target whose service desk is not a string is refused as invalid input and creates nothing', async () => {
    const fake = makeSite();
    const result = await seedStep(
      { context: ADMIN_CONTEXT, payload: { serviceDeskId: 42, engineeringProjectKey: 'PLAT' } },
      adminDepsFor(fake),
    );
    expect(result).toMatchObject({ ok: false, code: 'invalid-input' });
    expect(fake.writeLog).toEqual([]);
    expect(fake.issues.size).toBe(2);
  });

  it('find-candidates refuses a bug key that is not an issue key and searches nothing', async () => {
    const fake = makeSite();
    const out = await findHiddenMatches('PLAT-1 OR 1=1', findDepsFor(fake));
    expect(out.status).toBe('invalid-input');
    expect(out.candidates).toEqual([]);
    expect(fake.callLog).toEqual([]);
  });

  it('link-requests keeps the valid planted key, rejects the text that is not a key, and writes only the valid link', async () => {
    const fake = makeSite();
    await loadDemo(adminDepsFor(fake));
    const keys = seededKeys(fake);
    const out = await runLinkRequests(
      { bugKey: keys.bug, requestKeys: `${keys.U1}, drop table` },
      linkDepsFor(fake),
    );
    expect(out.linked).toEqual([keys.U1]);
    expect(out.rejected).toEqual([{ key: 'drop table', reason: 'invalid-key' }]);
    expect(fake.links).toEqual([PRE_EXISTING_LINK, { from: keys.bug, to: keys.U1, type: 'Relates' }]);
  });

  it('the panel reports a request with no work item key as an error, and a service request as not engineering', async () => {
    const fake = makeSite();
    const missingKey = await getImpact({ context: {} }, panelDepsFor(fake));
    expect(missingKey).toEqual({
      state: 'error',
      retryable: true,
      message: 'Could not load customer requests. Try again.',
    });
    const serviceRequest = await panelOf(PRE_EXISTING_REQUEST, panelDepsFor(fake));
    expect(serviceRequest.result.state).toBe('not-engineering');
  });
});

describe('the testing instructions quote the values the panel shows (AC-53)', () => {
  const doc = readFileSync(resolve(__dirname, '../../docs/TESTING.md'), 'utf8');
  const rowOf = (text: string, label: string): string => {
    const row = text.split(/\r?\n/).find((line) => line.startsWith(`| ${label} |`));
    if (row === undefined) throw new Error(`no table row for ${label}`);
    return row;
  };

  it('before linking: the message, the Jira priority and the mismatch warning match the empty panel', async () => {
    const fake = makeSite();
    await loadDemo(adminDepsFor(fake));
    const keys = seededKeys(fake);
    const panel = okPanel((await panelOf(keys.bug, panelDepsFor(fake))).view);
    const section = doc.slice(doc.indexOf('### Expected panel values before linking'), doc.indexOf('Jira says Low and'));

    expect(rowOf(section, 'Message')).toContain(`**${panel.empty?.title ?? ''}**`);
    expect(rowOf(section, 'Jira priority')).toContain(`**${panel.priorityText}**`);
    expect(panel.showMismatch).toBe(false);
    expect(rowOf(section, 'Priority mismatch warning')).toContain('None');
  });

  it('after linking: every expected value in the table matches the panel, including the explanation and mismatch sentence', async () => {
    const { fake, keys } = await loadedAndLinked();
    const panel = okPanel((await panelOf(keys.bug, panelDepsFor(fake))).view);
    const section = doc.slice(doc.indexOf('| Open linked requests |'));

    expect(rowOf(section, 'Open linked requests')).toContain(`**${panel.openCountText}**`);
    const orgRow = rowOf(section, 'Customer organizations affected');
    expect(orgRow).toContain(`**${panel.organizationCountText}**`);
    for (const org of panel.organizations) expect(orgRow).toContain(org.name);
    expect(rowOf(section, 'Requests with no organization')).toContain(`"${panel.noOrganizationText ?? ''}"`);
    expect(rowOf(section, 'Impact level (heading "Customer impact")')).toContain(`**${panel.impactLevel}**`);
    // The guide quotes the line with ordinary spaces; the panel keeps a non-breaking space either side of the sign.
    expect(rowOf(section, 'Explanation')).toContain(`"${(panel.whyText ?? '').replaceAll('\u00a0', ' ')}"`);
    const warningRow = rowOf(section, 'Warning');
    expect(warningRow).toContain(`**${panel.mismatchText ?? ''}**`);
    expect(warningRow).toContain(`"${panel.mismatchLine ?? ''}"`);
    expect(rowOf(section, 'Jira priority')).toContain(`**${panel.priorityText}**`);
  });
});

describe('evaluator-site edge cases reach the demo data page through the resolvers', () => {
  it('AC-69, AC-70: when the site keeps the sample bug on a non-Low priority, the load still finishes and the page names that priority', async () => {
    const fake = makeSite();
    fake.defaultPriorityName = 'Medium';
    fake.ignorePriorityOnCreate = true;
    fake.rejectPriorityEdit = true;
    const deps = adminDepsFor(fake);

    const progress = await loadDemo(deps);
    expect(progress.outcome).toBe('warning');
    expect([...fake.issues.values()].filter((i) => i.projectKey === 'ITS')).toHaveLength(9);

    const admin = toAdminViewModel({ status: await statusOf(deps), busy: false, serviceDeskId: null, engineeringProjectKey: null });
    expect(admin.priorityWarningText).toBe(
      'Your project would not let us set priority Low; the sample bug has priority Medium.',
    );
    expect(admin.createdLines).toContain('Sample bug priority: Medium');
  });

  it('AC-75, AC-76: when the screens reject labels the load stops with the exact message, and removal deletes the half-marked items too', async () => {
    const fake = makeSite();
    fake.rejectLabels = true;
    const deps = adminDepsFor(fake);

    const progress = await loadDemo(deps);
    expect(progress.outcome).toBe('warning');
    const status = await statusOf(deps);
    expect(status.blockedReason).toBe(SEED_MARKERS_REJECTED);
    const admin = toAdminViewModel({ status, busy: false, serviceDeskId: null, engineeringProjectKey: null });
    expect(admin.loadEnabled).toBe(false);
    expect(admin.removeEnabled).toBe(true);

    const removed = await removeDemo(deps);
    expect(removed.outcome).toBe('success');
    expect([...fake.issues.keys()].sort()).toEqual([PRE_EXISTING_BUG, PRE_EXISTING_REQUEST].sort());
    expect(fake.links).toEqual([PRE_EXISTING_LINK]);
  });

  it('AC-81: an organization with a demo name that the app did not create is neither used nor deleted, and the page reports it', async () => {
    const fake = makeSite();
    fake.organizations.set('org-9', { id: 'org-9', name: 'Acme Analytics [demo]', userCount: 0 });
    const deps = adminDepsFor(fake);

    const progress = await loadDemo(deps);
    expect(progress.outcome).toBe('warning');
    const status = await statusOf(deps);
    expect(status.blockedReason).toBe(seedOrganizationExists('Acme Analytics [demo]'));
    expect(status.created.organizations).toEqual([]);
    expect(fake.organizations.get('org-9')?.name).toBe('Acme Analytics [demo]');
    expect([...fake.issues.values()].filter((i) => i.projectKey === 'ITS')).toHaveLength(1);

    await removeDemo(deps);
    expect(fake.organizations.has('org-9')).toBe(true);
  });

  it('AC-82: when the user can no longer see the project that holds the demo data, load and remove refuse and name that project', async () => {
    const fake = makeSite();
    const deps = adminDepsFor(fake);
    await loadDemo(deps);
    const keys = seededKeys(fake);
    fake.invisibleProjectKeys.add('PLAT');
    const writesBefore = fake.writeLog.length;
    const expected = seedProjectNotVisible('PLAT');

    const load = await seedStep({ context: ADMIN_CONTEXT, payload: TARGET }, deps);
    expect(load.ok && load.data.outcome).toBe('refused');
    expect(load.ok && load.data.message).toBe(expected);

    const removal = await removeStep({ context: ADMIN_CONTEXT }, deps);
    expect(removal.ok && removal.data.outcome).toBe('refused');
    expect(removal.ok && removal.data.message).toBe(expected);

    expect(fake.issues.has(keys.bug)).toBe(true);
    expect(fake.writeLog).toHaveLength(writesBefore);
  });
});

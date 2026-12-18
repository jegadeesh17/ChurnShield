import { describe, expect, it } from 'vitest';
import type { SeedStatusView } from '../../../src/services/seeder/seeder';
import {
  NO_REQUEST_TYPE,
  NO_SERVICE_PROJECT,
  REQUIRES_JSM,
  SEED_ALREADY_PRESENT,
  SEED_BUSY,
  SEED_MARKERS_REJECTED,
  SEED_OTHER_ADMIN,
  SEED_REMOVING,
  seedProjectNotVisible,
} from '../../../src/shared/messages';
import type { AdminResult } from '../../../src/resolvers/admin';
import type { SeedProgress } from '../../../src/services/seeder/seeder';
import {
  defaultSelection,
  formatObservedSla,
  selectNotices,
  toAdminViewModel,
  toStepNotice,
  type StepNotice,
} from '../../../src/frontend/admin-view-model';

const DESK_A = { id: '10', projectKey: 'ITS', projectName: 'IT Support' };
const DESK_B = { id: '11', projectKey: 'HR', projectName: 'HR Help' };
const PROJ_A = { key: 'PLAT', name: 'Platform' };
const PROJ_B = { key: 'WEB', name: 'Website' };

const status = (extra: Partial<SeedStatusView> = {}): SeedStatusView => ({
  jsm: 'available',
  serviceDesks: [DESK_A],
  engineeringProjects: [PROJ_A],
  state: 'none',
  created: { linked: [], unlinked: [], organizations: [] },
  ...extra,
});

const TARGET = {
  serviceProjectKey: 'ITS',
  serviceProjectName: 'IT Support',
  engineeringProjectKey: 'PLAT',
  engineeringProjectName: 'Platform',
};

const chosen = { serviceDeskId: '10', engineeringProjectKey: 'PLAT' };

describe('defaultSelection', () => {
  it('pre-selects the only service project and the only engineering project', () => {
    expect(defaultSelection(status())).toEqual(chosen);
  });

  it('leaves a picker empty when there is more than one choice', () => {
    const s = status({ serviceDesks: [DESK_A, DESK_B], engineeringProjects: [PROJ_A, PROJ_B] });
    expect(defaultSelection(s)).toEqual({ serviceDeskId: null, engineeringProjectKey: null });
  });

  it('leaves a picker empty when there is no choice', () => {
    const s = status({ serviceDesks: [], engineeringProjects: [] });
    expect(defaultSelection(s)).toEqual({ serviceDeskId: null, engineeringProjectKey: null });
  });
});

describe('toAdminViewModel', () => {
  it('shows a loading state before the status arrives and enables nothing', () => {
    const vm = toAdminViewModel({ status: null, busy: false, ...chosen });
    expect(vm.loadEnabled).toBe(false);
    expect(vm.removeEnabled).toBe(false);
    expect(vm.stateText).toBeNull();
  });

  it('none: Load is enabled with a selection, Remove is disabled', () => {
    const vm = toAdminViewModel({ status: status(), busy: false, ...chosen });
    expect(vm.loadEnabled).toBe(true);
    expect(vm.removeEnabled).toBe(false);
    expect(vm.stateText).toBe('No demo data is loaded.');
    expect(vm.blockedText).toBeNull();
    expect(vm.createdLines).toEqual([]);
  });

  it('none: Load is disabled and says why until both projects are chosen', () => {
    const vm = toAdminViewModel({
      status: status({ serviceDesks: [DESK_A, DESK_B] }),
      busy: false,
      serviceDeskId: null,
      engineeringProjectKey: 'PLAT',
    });
    expect(vm.loadEnabled).toBe(false);
    expect(vm.selectionHint).toBe('Choose a service project and an engineering project.');
  });

  it('builds picker options from the status lists', () => {
    const vm = toAdminViewModel({
      status: status({ serviceDesks: [DESK_A, DESK_B], engineeringProjects: [PROJ_A, PROJ_B] }),
      busy: false,
      serviceDeskId: '11',
      engineeringProjectKey: 'WEB',
    });
    expect(vm.serviceOptions).toEqual([
      { label: 'IT Support (ITS)', value: '10' },
      { label: 'HR Help (HR)', value: '11' },
    ]);
    expect(vm.engineeringOptions).toEqual([
      { label: 'Platform (PLAT)', value: 'PLAT' },
      { label: 'Website (WEB)', value: 'WEB' },
    ]);
    expect(vm.selectedService).toEqual({ label: 'HR Help (HR)', value: '11' });
    expect(vm.selectedEngineering).toEqual({ label: 'Website (WEB)', value: 'WEB' });
  });

  it('ignores a selection that is no longer in the lists', () => {
    const vm = toAdminViewModel({ status: status(), busy: false, serviceDeskId: '99', engineeringProjectKey: 'GONE' });
    expect(vm.selectedService).toBeNull();
    expect(vm.selectedEngineering).toBeNull();
    expect(vm.loadEnabled).toBe(false);
  });

  it('partial, started by you: shows the projects in use, hides the pickers, Load needs no picks, Remove is enabled', () => {
    const vm = toAdminViewModel({
      status: status({ state: 'partial', target: TARGET, startedByYou: true, created: { bug: 'PLAT-1', linked: ['ITS-1'], unlinked: [], organizations: [] } }),
      busy: false,
      serviceDeskId: null,
      engineeringProjectKey: null,
    });
    expect(vm.stateText).toBe('Demo data is partly loaded.');
    expect(vm.targetText).toBe('Uses IT Support (ITS) and Platform (PLAT).');
    expect(vm.showPickers).toBe(false);
    expect(vm.sendPicks).toBe(false);
    expect(vm.selectionHint).toBe('Load again to finish it, or remove it.');
    expect(vm.loadEnabled).toBe(true);
    expect(vm.removeEnabled).toBe(true);
  });

  it('partial, started by another admin: Load is disabled with the reason as text, Remove is enabled (AC-36)', () => {
    const vm = toAdminViewModel({
      status: status({ state: 'partial', target: TARGET, startedByYou: false }),
      busy: false,
      ...chosen,
    });
    expect(vm.targetText).toBe('Uses IT Support (ITS) and Platform (PLAT).');
    expect(vm.showPickers).toBe(false);
    expect(vm.loadEnabled).toBe(false);
    expect(vm.removeEnabled).toBe(true);
    expect(vm.selectionHint).toContain('Only the administrator who started this load can finish it.');
    expect(vm.selectionHint).toContain('Remove demo data works for any Jira administrator.');
    expect(vm.selectionHint).not.toContain('Load again');
  });

  it('partial: a busy page disables Load and Remove even for the admin who started it', () => {
    const vm = toAdminViewModel({
      status: status({ state: 'partial', target: TARGET, startedByYou: true }),
      busy: true,
      serviceDeskId: null,
      engineeringProjectKey: null,
    });
    expect(vm.loadEnabled).toBe(false);
    expect(vm.removeEnabled).toBe(false);
  });

  it('loaded and removing: show the projects in use and need no picks', () => {
    for (const state of ['loaded', 'removing'] as const) {
      const vm = toAdminViewModel({
        status: status({ state, target: TARGET, startedByYou: false }),
        busy: false,
        serviceDeskId: null,
        engineeringProjectKey: null,
      });
      expect(vm.targetText).toBe('Uses IT Support (ITS) and Platform (PLAT).');
      expect(vm.showPickers).toBe(false);
      expect(vm.sendPicks).toBe(false);
      expect(vm.selectionHint).toBeNull();
      expect(vm.removeEnabled).toBe(true);
      expect(vm.loadEnabled).toBe(state === 'loaded');
    }
  });

  it('none: shows the pickers, sends the picks and has no target line', () => {
    const vm = toAdminViewModel({ status: status(), busy: false, ...chosen });
    expect(vm.showPickers).toBe(true);
    expect(vm.sendPicks).toBe(true);
    expect(vm.targetText).toBeNull();
  });

  it('AC-35: loaded keeps Load clickable so a second click reports the data is already present', () => {
    const vm = toAdminViewModel({ status: status({ state: 'loaded' }), busy: false, ...chosen });
    expect(vm.loadEnabled).toBe(true);
    expect(vm.removeEnabled).toBe(true);
    expect(vm.stateText).toBe('Demo data is loaded.');
  });

  it('the loaded status line does not repeat the second-load message, so a fresh load does not read as "nothing happened"', () => {
    const vm = toAdminViewModel({ status: status({ state: 'loaded' }), busy: false, ...chosen });
    expect(vm.stateText).not.toBe(SEED_ALREADY_PRESENT);
  });

  it('removing: Load is disabled with the finish-removing text, Remove resumes', () => {
    const vm = toAdminViewModel({ status: status({ state: 'removing' }), busy: false, ...chosen });
    expect(vm.loadEnabled).toBe(false);
    expect(vm.removeEnabled).toBe(true);
    expect(vm.stateText).toBe('Demo data is being removed. Finish removing it first.');
  });

  it('AC-41: JSM missing disables Load and shows "ChurnShield needs Jira Service Management, and your account needs access to it."', () => {
    const vm = toAdminViewModel({
      status: status({ jsm: 'missing', serviceDesks: [], engineeringProjects: [], blockedReason: REQUIRES_JSM }),
      busy: false,
      serviceDeskId: null,
      engineeringProjectKey: null,
    });
    expect(vm.loadEnabled).toBe(false);
    expect(vm.removeEnabled).toBe(false);
    expect(vm.blockedText).toBe('ChurnShield needs Jira Service Management, and your account needs access to it.');
  });

  it('AC-39: a blocked site disables Load and shows the reason even with a selection', () => {
    const vm = toAdminViewModel({
      status: status({ serviceDesks: [], blockedReason: NO_SERVICE_PROJECT }),
      busy: false,
      serviceDeskId: '10',
      engineeringProjectKey: 'PLAT',
    });
    expect(vm.loadEnabled).toBe(false);
    expect(vm.blockedText).toBe(NO_SERVICE_PROJECT);
  });

  it('blocked with demo data present still lets the admin remove it', () => {
    const vm = toAdminViewModel({
      status: status({ state: 'loaded', blockedReason: NO_SERVICE_PROJECT }),
      busy: false,
      ...chosen,
    });
    expect(vm.loadEnabled).toBe(false);
    expect(vm.removeEnabled).toBe(true);
  });

  it('busy disables both buttons', () => {
    const vm = toAdminViewModel({ status: status({ state: 'loaded' }), busy: true, ...chosen });
    expect(vm.loadEnabled).toBe(false);
    expect(vm.removeEnabled).toBe(false);
    expect(vm.pickersEnabled).toBe(false);
  });

  it('loaded: lists the bug, linked and created request keys, organizations and observed SLA counts', () => {
    const vm = toAdminViewModel({
      status: status({
        state: 'loaded',
        created: {
          bug: 'PLAT-1',
          linked: ['ITS-1', 'ITS-2'],
          unlinked: ['ITS-7'],
          organizations: ['Acme Analytics [demo]', 'Globex Retail [demo]'],
        },
        observedSla: { breached: 1, nearBreach: 1, onTrack: 2, paused: 1, noSla: 1 },
      }),
      busy: false,
      ...chosen,
    });
    expect(vm.createdLines).toEqual([
      'Bug: PLAT-1',
      'Linked requests: ITS-1, ITS-2',
      'Customer requests: ITS-7',
      'Organizations: Acme Analytics [demo], Globex Retail [demo]',
      'Observed SLA states: 1 breached, 1 near breach, 2 on track, 1 paused, 1 no SLA',
    ]);
  });

  it('lists request keys in project then numeric order without changing the stored order', () => {
    const unlinked = ['ITS-6365', 'ITS-10', 'ITS-6361'];
    const linked = ['PAY-2', 'ITS-9', 'ITS-100'];
    const vm = toAdminViewModel({
      status: status({
        state: 'loaded',
        created: { bug: 'PLAT-1', linked, unlinked, organizations: [] },
      }),
      busy: false,
      ...chosen,
    });
    expect(vm.createdLines).toContain('Customer requests: ITS-10, ITS-6361, ITS-6365');
    expect(vm.createdLines).toContain('Linked requests: ITS-9, ITS-100, PAY-2');
    expect(unlinked).toEqual(['ITS-6365', 'ITS-10', 'ITS-6361']);
  });

  it('lists items that removal found but did not delete', () => {
    const vm = toAdminViewModel({
      status: status({ foundNotDeleted: ['ITS-9', 'Acme Analytics [demo]'] }),
      busy: false,
      ...chosen,
    });
    expect(vm.foundNotDeletedText).toBe('Found, not deleted: ITS-9, Acme Analytics [demo]');
  });
});

describe('formatObservedSla', () => {
  it('formats every state in a fixed order', () => {
    expect(formatObservedSla({ breached: 0, nearBreach: 0, onTrack: 0, paused: 0, noSla: 0 })).toBe(
      'Observed SLA states: 0 breached, 0 near breach, 0 on track, 0 paused, 0 no SLA',
    );
  });

  it('AC-74: adds the number of SLAs the viewer cannot see when it is above zero', () => {
    expect(formatObservedSla({ breached: 1, nearBreach: 0, onTrack: 2, paused: 0, noSla: 1, notVisible: 3 })).toBe(
      'Observed SLA states: 1 breached, 0 near breach, 2 on track, 0 paused, 1 no SLA, 3 SLA not visible',
    );
  });

  it.each([[0], [undefined], [-2], [Number.NaN]])('AC-74: leaves the count out when notVisible is %s', (notVisible) => {
    const line = formatObservedSla({ breached: 0, nearBreach: 0, onTrack: 0, paused: 0, noSla: 0, notVisible });
    expect(line).toBe('Observed SLA states: 0 breached, 0 near breach, 0 on track, 0 paused, 0 no SLA');
  });
});

describe('sample bug priority (AC-69, AC-70)', () => {
  const view = (extra: Partial<SeedStatusView>) =>
    toAdminViewModel({ status: status({ state: 'loaded', target: TARGET, ...extra }), busy: false, ...chosen });

  it('AC-69: shows the priority name right after the bug', () => {
    const vm = view({ created: { bug: 'PLAT-1', linked: [], unlinked: [], organizations: [] }, bugPriority: { name: 'Low', lowEquivalent: true } });
    expect(vm.createdLines).toEqual(['Bug: PLAT-1', 'Sample bug priority: Low']);
    expect(vm.priorityWarningText).toBeNull();
  });

  it('AC-70: warns when the project would not take a Low-equivalent priority', () => {
    const vm = view({ bugPriority: { name: 'Medium', lowEquivalent: false } });
    expect(vm.createdLines).toContain('Sample bug priority: Medium');
    expect(vm.priorityWarningText).toBe('Your project would not let us set priority Low; the sample bug has priority Medium.');
  });

  it('shows neither line for a ledger written before the priority was recorded', () => {
    const vm = view({});
    expect(vm.createdLines.some((l) => l.includes('priority'))).toBe(false);
    expect(vm.priorityWarningText).toBeNull();
  });

  it('shows nothing before the first status read', () => {
    const vm = toAdminViewModel({ status: null, busy: true, ...chosen });
    expect(vm.priorityWarningText).toBeNull();
  });
});

describe('selectNotices (AC-85)', () => {
  const stepError: StepNotice = { appearance: 'error', title: 'Something went wrong', text: 'Removing demo data failed.' };
  const stepOk: StepNotice = { appearance: 'success', title: 'Completed', text: 'Demo data loaded.' };

  it('a failed status read replaces a failed step notice, leaving one error', () => {
    expect(selectNotices({ step: stepError, statusError: 'Reading failed.', blockedText: null })).toEqual({
      step: null,
      statusError: 'Reading failed.',
      blockedText: null,
      priorityWarningText: null,
    });
  });

  it.each([
    ['load', 'Loading demo data failed and the page could not read its status. Select Try again, then run the step again.'],
    ['remove', 'Removing demo data failed and the page could not read its status. Select Try again, then run the step again.'],
  ] as const)(
    'AC-85: when the %s step failed and the status read failed too, the one notice names both',
    (operation, text) => {
      const out = selectNotices({ step: stepError, statusError: 'Reading failed.', blockedText: null, operation });
      expect(out.step).toBeNull();
      expect(out.statusError).toBe(text);
    },
  );

  it('AC-85: a failed status read with no failed step keeps its own text', () => {
    const out = selectNotices({ step: null, statusError: 'Reading failed.', blockedText: null, operation: 'load' });
    expect(out.statusError).toBe('Reading failed.');
  });

  it('AC-85: a status error next to a step that did not fail keeps its own text', () => {
    const out = selectNotices({ step: stepOk, statusError: 'Reading failed.', blockedText: null, operation: 'load' });
    expect(out.statusError).toBe('Reading failed.');
  });

  it('keeps a step notice that is not an error next to a status error', () => {
    expect(selectNotices({ step: stepOk, statusError: 'Reading failed.', blockedText: null }).step).toBe(stepOk);
  });

  it('a refused step is not a failed step: a status error next to it keeps its own text, as a separate notice', () => {
    const refused: StepNotice = { appearance: 'warning', title: 'Not completed', text: 'Another demo data operation is running.' };
    const out = selectNotices({ step: refused, statusError: 'Reading failed.', blockedText: null, operation: 'load' });
    expect(out.step).toBe(refused);
    expect(out.statusError).toBe('Reading failed.');
  });

  it('keeps a step error when the status read worked', () => {
    expect(selectNotices({ step: stepError, statusError: null, blockedText: null }).step).toBe(stepError);
  });

  it('AC-81: shows the blocked text once when the step notice already carries it', () => {
    const refused: StepNotice = { appearance: 'warning', title: 'Not completed', text: 'An organization named \u201cX [demo]\u201d already exists.' };
    const out = selectNotices({ step: refused, statusError: null, blockedText: refused.text });
    expect(out.step).toBe(refused);
    expect(out.blockedText).toBeNull();
  });

  it('AC-70: shows the priority warning once when the step notice already carries it', () => {
    const warning = 'Your project would not let us set priority Low; the sample bug has priority Medium.';
    const carried: StepNotice = { appearance: 'warning', title: 'Completed with items to review', text: warning };
    const withOther: StepNotice = {
      appearance: 'warning',
      title: 'Completed with items to review',
      text: `Demo data loaded, but some items could not be verified. ${warning}`,
    };
    expect(selectNotices({ step: carried, statusError: null, blockedText: null, priorityWarningText: warning }).priorityWarningText).toBeNull();
    expect(selectNotices({ step: withOther, statusError: null, blockedText: null, priorityWarningText: warning }).priorityWarningText).toBeNull();
  });

  it('AC-70: shows the priority warning when no step notice carries it', () => {
    const warning = 'Your project would not let us set priority Low; the sample bug has priority Medium.';
    expect(selectNotices({ step: null, statusError: null, blockedText: null, priorityWarningText: warning }).priorityWarningText).toBe(warning);
    expect(selectNotices({ step: stepOk, statusError: null, blockedText: null, priorityWarningText: warning }).priorityWarningText).toBe(warning);
  });

  it('AC-70: shows the priority warning when the failed status read replaced the step notice that carried it', () => {
    const warning = 'Your project would not let us set priority Low; the sample bug has priority Medium.';
    const carried: StepNotice = { appearance: 'error', title: 'Something went wrong', text: warning };
    const out = selectNotices({ step: carried, statusError: 'Reading failed.', blockedText: null, priorityWarningText: warning });
    expect(out.priorityWarningText).toBe(warning);
  });

  it('shows the blocked text when no step notice repeats it', () => {
    expect(selectNotices({ step: stepOk, statusError: null, blockedText: 'Blocked.' }).blockedText).toBe('Blocked.');
    expect(selectNotices({ step: null, statusError: null, blockedText: 'Blocked.' }).blockedText).toBe('Blocked.');
  });
});

describe('toStepNotice', () => {
  const step = (outcome: SeedProgress['outcome'], message: string, phase = 'done'): AdminResult<SeedProgress> => ({
    ok: true,
    data: { done: true, phase, message, outcome, status: status() },
  });

  it('success outcome is a success notice titled "Completed"', () => {
    expect(toStepNotice(step('success', 'Demo data loaded.'))).toEqual({
      appearance: 'success',
      title: 'Completed',
      text: 'Demo data loaded.',
    });
  });

  it('warning outcome is a warning notice that says in words there are items to review', () => {
    expect(toStepNotice(step('warning', 'Demo data loaded, but some items could not be verified.'))).toEqual({
      appearance: 'warning',
      title: 'Completed with items to review',
      text: 'Demo data loaded, but some items could not be verified.',
    });
  });

  it('refused outcome is a warning notice with a neutral title that does not claim nothing changed', () => {
    const notice = toStepNotice(step('refused', 'Another demo data operation is running. Try again in a minute.', 'busy'));
    expect(notice).toEqual({
      appearance: 'warning',
      title: 'Not completed',
      text: 'Another demo data operation is running. Try again in a minute.',
    });
    expect(notice.title).not.toMatch(/nothing was changed/i);
  });

  it('the appearance comes from the outcome, never from the message text', () => {
    // The same wording under each outcome gives a different appearance.
    const text = 'Demo data loaded.';
    expect(toStepNotice(step('success', text)).appearance).toBe('success');
    expect(toStepNotice(step('warning', text)).appearance).toBe('warning');
    expect(toStepNotice(step('refused', text)).appearance).toBe('warning');
  });

  it.each([
    ['blocked', 'An organization named \u201cAcme Analytics [demo]\u201d already exists.'],
    ['blocked', SEED_MARKERS_REJECTED],
    ['blocked', REQUIRES_JSM],
    ['project-not-visible', seedProjectNotVisible('ITS')],
    ['busy', SEED_BUSY],
    ['removing', SEED_REMOVING],
    ['other-admin', SEED_OTHER_ADMIN],
    ['blocked', NO_REQUEST_TYPE],
  ])('a step refused for a setup reason (%s) is a warning titled "Not completed" with its own text', (phase, message) => {
    expect(toStepNotice(step('refused', message, phase))).toEqual({
      appearance: 'warning',
      title: 'Not completed',
      text: message,
    });
  });

  it('an invalid project choice says to choose both projects, not to check issue keys', () => {
    const notice = toStepNotice(step('refused', 'The request was not valid. Check the issue keys and try again.', 'invalid'));
    expect(notice.appearance).toBe('warning');
    expect(notice.text).toBe('Choose a service project and an engineering project, then load again.');
    expect(notice.text).not.toContain('issue keys');
  });

  it('the resolver error envelope is an error notice with its own message', () => {
    expect(toStepNotice({ ok: false, code: 'not-admin', message: 'Only Jira administrators can manage demo data.' })).toEqual({
      appearance: 'error',
      title: 'Something went wrong',
      text: 'Only Jira administrators can manage demo data.',
    });
  });

  it.each(['transient', 'api-error', 'unexpected', 'not-visible'] as const)(
    'a failed step (error envelope %s) stays an error notice',
    (code) => {
      const notice = toStepNotice({ ok: false, code, message: 'Loading demo data failed. Try again.' });
      expect(notice).toEqual({ appearance: 'error', title: 'Something went wrong', text: 'Loading demo data failed. Try again.' });
    },
  );

  it('an invalid-input error envelope also avoids the issue-key wording', () => {
    const notice = toStepNotice({
      ok: false,
      code: 'invalid-input',
      message: 'Loading demo data failed. The request was not valid. Check the issue keys and try again.',
    });
    expect(notice.appearance).toBe('error');
    expect(notice.text).not.toContain('issue keys');
  });
});

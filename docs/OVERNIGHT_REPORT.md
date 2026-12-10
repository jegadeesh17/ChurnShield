# Overnight build report

Sources: `.agents/tasks/overnight/log.md`, `git log --oneline`, `docs/TASKS.json`, the "Spike results" table in `docs/ARCHITECTURE.md`, `docs/OVERNIGHT_BLOCKERS.md`, `.ui-review/checks/`.
The sections below the "Follow-up run" heading were written after the first run; the earlier text describes the state at `587d89f`.

## Top: push result and questions for the owner

**Push:** `git push` (plain, run once) succeeded: `d800a5f..587d89f  main -> main` to `https://github.com/jegadeesh17/ChurnShield.git`. Nothing is left unpushed. `docs/TASKS.json` is git-excluded (`.git/info/exclude`), so no tick commit exists or was needed; its ticks match the log and git history (53 done, 3 skipped conditional, 2 skipped stretch, 6 blocked, 1 blocked with partial pass).

**Latest full check I saw pass** (`npm run lint && npm run typecheck && npm test && forge lint`, run in this step on HEAD `587d89f`): lint exit 0, typecheck exit 0, 38 test files / 598 tests passed (agent eval slow test reports mean recall 1.00, precision 1.00), `forge lint`: "No issues found". I did not redeploy in this step: the manifest and scopes are unchanged since `4c89b2f`, and the log records the dev-site deploy for the last UI change (M3 craft pass) and a production deploy (version 2.0.0).

**Not done (stated plainly):**
- The judge install link does not exist. Distribution in the Developer Console is still "Not sharing".
- `docs/TESTING.md`, the judge instructions for the submission form, the demo video script, the "Why this is new" statement, the README "How this was built" section and the fresh-site walkthrough (M3-TASK-05 to 09) were not written or run. They depend on the install link.
- Stretch tasks (Marketplace listing prep, `rovo:mcp`) were not started.
- Not checked on the dev site: non-admin refusal on the admin page, a user without a JSM licence, a user without Rovo, the JSM-missing 404 path (no second account or JSM-free site was available).

**Questions for the owner, in order:**
1. **Distribution (blocks M3-TASK-05 to 09).** Give me, or enter in the Developer Console: company name/department, customer support contact, privacy policy URL and terms of service URL. Answer the Personal Data Declaration (currently "No"; ADR-0022 says the pseudonymous `loadedByHash` needs review: answer No, or Yes because of the account-ID hash). Then enable sharing with anyone, Jira checked, at https://developer.atlassian.com/console/myapps/96100143-14bf-4b07-80fd-f5fe4ddc2d92/manage/distribution so the install link can go into `docs/TESTING.md`. Any existing production install needs `forge install --upgrade` (the production deploy reported new scopes/egress).
2. **AC-34 timing.** Load demo data took 122.9 s on a timed run (first run between 95 s and 132 s), against "within 2 minutes". Either (a) accept about 2 minutes and reword AC-34 and the M1 checklist to "about 2 minutes", or (b) approve a seeder change that creates the 13 requests with small concurrency (for example 3 at a time). I changed nothing because the task listed only `docs/ARCHITECTURE.md`.
3. **Testing instructions note (no decision needed).** The admin page is reached at Manage apps > ChurnShield > Get started (`useAsGetStarted`), not in the Apps sidebar. `docs/TESTING.md` must say so.

## M1: impact panel, score, seeder, admin page

**Tasks completed (33 of 34).** Hashes from `git log`; tasks with no row in the log are matched by commit subject.

| Task | Commit |
|---|---|
| M1-TASK-01 Node update | none (machine change, no repo commit); status `done` in TASKS.json, I could not confirm it from git |
| M1-TASK-02 tooling scaffold | d7ac3ea (plus 3ded2b0 allow emit for the Forge bundler) |
| M1-TASK-03 manifest with stubs | 4c89b2f |
| M1-TASK-04 spike S1 | 86b5273 |
| M1-TASK-05 spike S2 | 8c7e096 (panel resolver and probe; the S2 result row has no separate commit I could match) |
| M1-TASK-06 spike S4 | a1d6289 |
| M1-TASK-07 spike S3 | d676b5f |
| M1-TASK-08 spike S10 | cf3e781 |
| M1-TASK-09 spike S8 | d0c787c |
| M1-TASK-10 spike S12 | 061abbf |
| M1-TASK-11 shared foundations | 25bf805 |
| M1-TASK-12 impact score | cd2e7b8 |
| M1-TASK-13 JiraJsmPort and fake | f802d78 |
| M1-TASK-14 DemoDataPort | 059d779 |
| M1-TASK-15 KeyValueStore | 52010cf |
| M1-TASK-16 live adapter 1 | 8998eaf |
| M1-TASK-17 live adapter 2 | de7f7dc |
| M1-TASK-18 live DemoDataPort 1 | 058de28 |
| M1-TASK-19 live DemoDataPort 2 | 0589acf |
| M1-TASK-20 ImpactService | 7dce811 |
| M1-TASK-21 panel resolver | a580e16, 3512b9c |
| M1-TASK-22 view model | dcde2f9 |
| M1-TASK-23 panel UI | 4151cc7 |
| M1-TASK-24 seeder dataset and ledger | 93b7534 |
| M1-TASK-25 seeder status | f6be0d9 |
| M1-TASK-26 seeder loadStep | be937c2 |
| M1-TASK-27 seeder recovery | 33ae462 |
| M1-TASK-28 SLA shaping | 77903c3 |
| M1-TASK-29 seeder removeStep | d28ff1d |
| M1-TASK-30 admin resolver | 21402b8 |
| M1-TASK-31 admin page UI | c908ffb |
| M1-TASK-32 structural tests | 32106b5 |
| M1-TASK-33 privacy tests | 5e34d87 |

**Spike results:** S1 PASS; S2 PASS (no-JSM-licence user not tested); S4 PARTIAL (200 path PASS, 404 path not tested); S3 PASS (no real running cycle captured, fixture hand-edited); S10 FAIL on the `issueErrors` criterion (fallback taken: per-key GET with concurrency 5, 403/404 omitted); S8 PASS; S12 PARTIAL PASS (running SLAs observed; no breached and no "no SLA" request).

**Blocked:** M1-TASK-34 (deploy and dev-site checks). Load, second load ("Demo data is already present"), seeded panel values (6 open, 3 orgs plus 1 none, Low, Critical, mismatch), JSM request shows no score, and remove all PASS. AC-34 timing missed: 122.9 s vs 120 s. Docs commit `4a9d677`. Non-admin refusal not checked. Question 2 above.

**Full check at M1 close (from the log):** PASS (28 files, 453 tests, `forge lint` no issues).

**Screenshots (`.ui-review/checks/`):** panel-s2-issue-view, panel-s2-probe-ok, panel-s4-jsm-info-200, panel-s3-sla-probe, panel-s10-bug-probe, seed-s8-write-probe, panel-s12-sla-its-6265, panel-s12-delete-check, panel-s12-jql-no-spike-items, panel-plat-1, panel-impact-summary, admin-initial, admin-load-complete, admin-load-twice-already-present, panel-seeded-bug-mismatch, panel-jsm-request-no-score, admin-remove-complete.

## M2: Rovo agent

**Tasks completed (17 of 20).**

| Task | Commit |
|---|---|
| M2-TASK-01 spike S7 | 97dd491 |
| M2-TASK-02 spike S6 | 9ec5261 |
| M2-TASK-03 spike S5 | f45d6fa |
| M2-TASK-04 spike S11 | ee9feea |
| M2-TASK-05 spike S9 | adff854 |
| M2-TASK-06 text helpers | 373a8cf |
| M2-TASK-07 live searchRequests, getDraftFields | 4d354ae |
| M2-TASK-08 CandidateService | 467bf3b |
| M2-TASK-09 seeded recall test | 8a3c998 |
| M2-TASK-10 LinkService | 3c671d7 |
| M2-TASK-11 DraftContextService | 08eebac |
| M2-TASK-12 action handlers 1 | 75ffcf9 |
| M2-TASK-13 action handlers 2 | c906541 |
| M2-TASK-14 agent prompt | 918d961 |
| M2-TASK-15 Find hidden matches button | 9a14101 |
| M2-TASK-19 eval set and scorer | 7df8cfb |
| M2-TASK-20 deploy, 5 eval runs, UAT | 77550da |

**Spike results:** S7 PASS (inputs top level, `asUser` 200, no `context.jira.issueKey`); S6 PASS (Rovo shows a "Please review" card before every `link-requests` call; no auto-approve); S5 PASS (`rovo.open` opens the agent with the prompt; rejection path not tested); S11 PASS (`rovo.isEnabled` returns boolean; false/rejection not observed); S9 PASS (0 leaks in 5 drafts; 5 runs do not rule out a rare leak); M2 UAT PASS (AC-33 agent-level mean recall 1.00, precision 1.00 over 5 runs; AC-13, 17, 18, 21, 22, 27, 32 PASS).

**Skipped (conditional, by design):** M2-TASK-16 (S7 passed), M2-TASK-17 and M2-TASK-18 (S6 passed). None blocked.

**Full check at M2 close (from the log):** PASS (38 files, 589 tests, `forge lint` no issues). Not checked: a user without Rovo, a second non-admin account.

**Screenshots:** agent-action-probe-s7, agent-link-confirmation-call1, agent-link-confirmation-after-call1, agent-link-confirmation-new-conversation, panel-rovo-open-click, panel-rovo-is-enabled, agent-draft-leak-run1, agent-draft-leak-run5, panel-find-matches-button, panel-find-matches-rovo-open, m2-admin-load-complete, m2-admin-remove-complete, m2-agent-run1-proposals to m2-agent-run4-proposals, m2-agent-link-confirmation-card, m2-agent-link-result, m2-agent-draft-update, m2-panel-before-link, m2-panel-after-proposals-no-link, m2-panel-after-link-8-open, m2-panel-after-unlink-7-open. (`rovo-chat-entry.png` exists but the log does not tie it to a task.)

## M3: Rovo-missing, empty states, judge materials

**Tasks completed (3 of 11).**

| Task | Commit |
|---|---|
| M3-TASK-01 Rovo-missing guard | eaef082 |
| M3-TASK-02 empty states and not-engineering state | 72f697f (browser check deferred to the craft pass; view-model unit tests cover AC-45/46/47) |
| M3-TASK-03 UI craft pass | 587d89f (verified through accessibility snapshots; the "+N more organizations" cap is code-only because demo data has at most 4 organizations) |

**Blocked:** M3-TASK-04 (production deploy and judge install link). `forge deploy -e production` PASS (version 2.0.0, eligible for Runs on Atlassian), but distribution cannot be enabled without owner-supplied vendor details (question 1).
**Blocked because they depend on M3-TASK-04:** M3-TASK-05 (TESTING.md), 06 (judge instructions), 07 (demo video script), 08 (why this is new, README), 09 (release walkthrough).
**Skipped (stretch):** M3-TASK-10 (Marketplace listing), M3-TASK-11 (`rovo:mcp`).

**Full check (M3):** PASS. Seen in this step on HEAD `587d89f`: lint 0, typecheck 0, 598 tests in 38 files, `forge lint` no issues. The log also records the same result (598 tests) before the production deploy.

**Spike results:** none in M3.

**Screenshots:** m3-admin-initial, m3-admin-loading-spinner, m3-panel-craft-pass, release-distribution-not-sharing. Also present: release-console-login-required, release-console-distribution (console checks).

## Counts

| Milestone | Done | Blocked | Skipped |
|---|---|---|---|
| M1 (34) | 33 | 1 (AC-34 timing) | 0 |
| M2 (20) | 17 | 0 | 3 (conditional) |
| M3 (11) | 3 | 6 (4 to 9) | 2 (stretch) |

State of the repo: `main` at `587d89f`, pushed. Untracked and left uncommitted on purpose: `docs/OVERNIGHT_BLOCKERS.md`, `docs/OVERNIGHT_REPORT.md`, `.playwright-mcp/`. Demo data is still loaded on the dev site from the M3 craft pass.

## Follow-up run

Summary of the run after `587d89f`. Nothing was pushed in this run.

- **AC-34 load time:** the seeder now creates, marks and links the demo requests three at a time (`4f2ccea`). "Load demo data" with ITS + PLAT took 51.2 s from click to "Demo data loaded." on the dev site: PASS against the 120 s limit (it was 122.9 s before). Removal took 62.7 s, and 52.4 s on a second run. The M1-TASK-34 entry in `docs/OVERNIGHT_BLOCKERS.md` is marked resolved.
- **Judge documents written:** `docs/TESTING.md` (first line "Requires Jira Service Management and Rovo"), the testing instructions and "Why this is new" statement (122 words) in `docs/SUBMISSION.md`, `docs/DEMO_VIDEO_SCRIPT.md` (opens with the agent finding hidden requests), and `README.md`, with structural tests for the testing document and the word limit.
- **Docs check on the dev site:** every number in `docs/TESTING.md` matched the live panel on PLAT-33515 and the admin page. Three instructions were wrong and are fixed: the route to the demo data page (Settings > Marketplace apps > Manage apps > Take me there > Connected apps > ChurnShield "..." menu > Get Started), opening the agent by hand (Ask Rovo > Change agent > search "ChurnShield"), and the removal time. Demo data was then removed; the dev site is left with demo data REMOVED.
- **Not done:** the fresh-site walkthrough (M3-TASK-09) was NOT run. It needs the install link, which does not exist because distribution is still "Not sharing" (vendor details and the Personal Data Declaration need the owner). The "about 10 minutes" figure is an estimate. The demo video script is timed from word counts only (3:17) and has not been read aloud. The "Why this is new" claim about other products was not researched. Browser checks needing a second account, a JSM-free site or a user without Rovo are parked. Details are in `docs/OVERNIGHT_BLOCKERS.md`, "Open points for the owner".
- **Not changed:** nothing in the Developer Console or distribution settings, no vendor, privacy or contact details entered, no production deploy in this run.

**Commits in this run** (`git log 587d89f..HEAD --oneline`, plus the docs commit that adds this section):

- `567a5d8` docs(testing): correct demo data page route, agent picker steps and removal time
- `17c0efb` docs(blockers): record pending install link and fresh-site walkthrough
- `8d56f3c` docs(readme): add project readme with install, test commands and how this was built
- `7ca7cb8` docs(submission): add why-this-is-new statement with a word-limit test
- `6c69e18` docs(demo): add demo video script that opens with the agent
- `f57002a` docs(submission): add judge testing instructions for the submission form
- `ac990e9` docs(testing): add evaluator testing instructions with expected demo values
- `1e80ae3` docs(seeder): record demo load timing after concurrent creation
- `4f2ccea` perf(seeder): create, mark and link demo requests three at a time

**`INSTALL_LINK_PENDING` locations:** `README.md:20`, `docs/TESTING.md:18` (install step), `docs/TESTING.md:132` (status note), `docs/SUBMISSION.md:9`, and `docs/OVERNIGHT_BLOCKERS.md:20` (a record of the placeholder, not a link slot). Replace the first four with the real install link after sharing is enabled.

**Full check on the follow-up HEAD:** `npm run lint` exit 0, `npm run typecheck` exit 0, `npm test` 41 files / 625 tests passed (agent eval mean recall 1.00, precision 1.00), `forge lint` "No issues found".

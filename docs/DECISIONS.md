# Architecture Decision Records

Why ChurnShield is built the way it is: one record per decision, oldest first. The resulting design is in [architecture](ARCHITECTURE.md); requirements are in the [specification](SPEC.md).

| ID | Title | Status | Date |
|---|---|---|---|
| [ADR-0001](#adr-0001-forge-app-in-typescript-with-ui-kit) | Forge app in TypeScript with UI Kit | Accepted | 2026-12-09 |
| [ADR-0002](#adr-0002-rovo-agent-as-the-only-ai) | Rovo agent as the only AI | Accepted | 2026-12-09 |
| [ADR-0003](#adr-0003-all-atlassian-api-calls-run-as-the-current-user) | All Atlassian API calls run as the current user | Superseded by ADR-0019 | 2026-12-09 |
| [ADR-0004](#adr-0004-per-viewer-figures-with-no-stored-snapshot) | Per-viewer figures with no stored snapshot | Accepted | 2026-12-09 |
| [ADR-0005](#adr-0005-open-rovo-chat-from-the-panel-with-a-manual-fallback) | Open Rovo chat from the panel with a manual fallback | Accepted | 2026-12-09 |
| [ADR-0006](#adr-0006-link-confirmation-by-rovo-write-actions-with-a-panel-fallback) | Link confirmation by Rovo write actions with a panel fallback | Superseded by ADR-0021 | 2026-12-09 |
| [ADR-0007](#adr-0007-sla-state-from-the-jsm-request-sla-api) | SLA state from the JSM request SLA API | Accepted | 2026-12-09 |
| [ADR-0008](#adr-0008-demo-data-in-existing-projects-with-marker-based-cleanup) | Demo data in existing projects with marker-based cleanup | Superseded by ADR-0018 | 2026-12-09 |
| [ADR-0009](#adr-0009-relates-link-type-for-new-links) | Relates link type for new links | Accepted | 2026-12-09 |
| [ADR-0010](#adr-0010-additive-impact-score-with-a-fixed-priority-mapping) | Additive impact score with a fixed priority mapping | Superseded by ADR-0028 | 2026-12-09 |
| [ADR-0011](#adr-0011-demo-data-page-as-a-jira-admin-page) | Demo data page as a Jira admin page | Accepted | 2026-12-09 |
| [ADR-0012](#adr-0012-agent-evaluation-set-and-pass-thresholds) | Agent evaluation set and pass thresholds | Superseded by ADR-0020 | 2026-12-09 |
| [ADR-0013](#adr-0013-forge-key-value-store-as-the-only-storage) | Forge key-value store as the only storage | Superseded by ADR-0022 | 2026-12-09 |
| [ADR-0014](#adr-0014-bounded-candidate-search-with-agent-supplied-terms) | Bounded candidate search with agent-supplied terms | Accepted | 2026-12-09 |
| [ADR-0015](#adr-0015-vitest-with-lint-and-structural-tests) | Vitest with lint and structural tests | Accepted | 2026-12-09 |
| [ADR-0016](#adr-0016-forge-cli-and-nodejs-versions) | Forge CLI and Node.js versions | Accepted | 2026-12-09 |
| [ADR-0017](#adr-0017-issue-panel-on-every-work-item-with-in-panel-guards) | Issue panel on every work item with in-panel guards | Accepted | 2026-12-09 |
| [ADR-0018](#adr-0018-demo-data-removal-only-from-the-installation-ledger) | Demo data removal only from the installation ledger | Accepted | 2026-12-09 |
| [ADR-0019](#adr-0019-current-user-calls-with-a-permission-checked-fallback-for-rovo-actions) | Current-user calls with a permission-checked fallback for Rovo actions | Accepted | 2026-12-09 |
| [ADR-0020](#adr-0020-untrusted-customer-text-and-an-injection-evaluation-case) | Untrusted customer text and an injection evaluation case | Superseded by ADR-0025 | 2026-12-09 |
| [ADR-0021](#adr-0021-link-confirmation-with-spike-pass-criteria-and-a-per-user-fallback) | Link confirmation with spike pass criteria and a per-user fallback | Accepted | 2026-12-09 |
| [ADR-0022](#adr-0022-storage-contents-including-pseudonymous-user-references) | Storage contents including pseudonymous user references | Accepted | 2026-12-09 |
| [ADR-0023](#adr-0023-honest-step-outcomes-and-partial-load-details-on-the-demo-data-page) | Honest step outcomes and partial-load details on the demo data page | Accepted | 2026-12-10 |
| [ADR-0024](#adr-0024-pass-the-platform-consent-error-through-every-error-handler) | Pass the platform consent error through every error handler | Accepted | 2026-12-16 |
| [ADR-0025](#adr-0025-demo-dataset-with-nothing-linked-at-load) | Demo dataset with nothing linked at load | Accepted | 2026-12-16 |
| [ADR-0026](#adr-0026-score-explanation-built-in-the-panel-view-model) | Score explanation built in the panel view model | Accepted | 2026-12-16 |
| [ADR-0027](#adr-0027-requests-whose-sla-the-viewer-cannot-see-stay-counted) | Requests whose SLA the viewer cannot see stay counted | Accepted | 2026-12-16 |
| [ADR-0028](#adr-0028-priority-mapping-by-name-then-by-system-priority-id) | Priority mapping by name, then by system priority id | Accepted | 2026-12-16 |
| [ADR-0029](#adr-0029-treat-a-forbidden-jsm-check-as-jsm-missing) | Treat a forbidden JSM check as JSM missing | Accepted | 2026-12-16 |
| [ADR-0030](#adr-0030-seed-marker-order-and-a-stop-when-screens-reject-markers) | Seed marker order and a stop when screens reject markers | Accepted | 2026-12-16 |
| [ADR-0031](#adr-0031-desk-eligibility-probed-per-step-with-a-ten-minute-cache) | Desk eligibility probed per step with a ten-minute cache | Accepted | 2026-12-16 |
| [ADR-0032](#adr-0032-per-project-retry-when-the-candidate-search-is-rejected) | Per-project retry when the candidate search is rejected | Accepted | 2026-12-16 |
| [ADR-0033](#adr-0033-atomic-demo-data-lock-with-create-only-key-writes) | Atomic demo data lock with create-only key writes | Accepted | 2026-12-16 |
| [ADR-0034](#adr-0034-evaluator-site-hardening-for-limits-redaction-moved-keys-and-demo-data-recovery) | Evaluator-site hardening for limits, redaction, moved keys and demo data recovery | Accepted | 2026-12-16 |

## ADR-0001: Forge app in TypeScript with UI Kit

Date: 2026-12-09
Status: Accepted

### Context

ChurnShield must run inside Atlassian, keep the "Runs on Atlassian" eligibility, and be usable by evaluators on a fresh site. Forge functions run on Node.js only. JSM is not a separate host product for Forge apps, and multi-app compatibility supports only Jira and Confluence.

### Decision

One Forge app with Jira as the host product, written in TypeScript on the `nodejs24.x` runtime. JSM data is read and written through the Jira and JSM REST APIs. Both screens use UI Kit (`render: native`), which renders with Atlassian's design system. Custom UI is not used because every acceptance criterion can be met with UI Kit components.

### Alternatives considered

- Custom UI (React bundle in an iframe): more layout freedom, but a second build pipeline and no criterion needs it.
- Forge Remote or containers for a Python backend: loses "Runs on Atlassian" or has no free allowance.
- Multi-app Jira plus Confluence: Confluence is out of scope, and multi-app listings must be paid.

### Consequences

The UI looks native with no design work. Layout is limited to UI Kit components. Everything ships with one `forge deploy`.

## ADR-0002: Rovo agent as the only AI

Date: 2026-12-09
Status: Accepted

### Context

Matching differently worded requests and drafting customer text need a language model. Forge LLM usage is billed to the developer from the first token, while Rovo agent usage is billed to the site's organization from its Rovo allowance. `rovo:skill` is in Preview and requires `app.rovo` metadata from 2027-01-05.

### Decision

All AI runs in one Forge `rovo:agent` with three `action` modules. The app declares no `llm` module, no `permissions.external`, and no `rovo:skill`. Everything the app computes itself (impact score, filtering, validation, redaction) is plain code.

### Alternatives considered

- `@forge/llm` for matching inside a function: developer-billed with no free allowance.
- An external AI service: needs egress, loses "Runs on Atlassian", and needs a paid key.
- `rovo:skill` alongside the agent: Preview, extra metadata deadline during evaluation, and no criterion needs it.

### Consequences

The app costs nothing to run for AI. Agent quality depends on Rovo and is measured by the evaluation set ([ADR-0012](#adr-0012-agent-evaluation-set-and-pass-thresholds)). Sites without Rovo get the panel only.

## ADR-0003: All Atlassian API calls run as the current user

Date: 2026-12-09
Status: Superseded by ADR-0019

### Context

The specification requires permission-aware reads (AC-11, AC-51) and links attributed to the user (AC-23). The app's own Forge user is not an agent in any service project by default.

### Decision

Every REST call, including seeder writes and deletes, uses `api.asUser()`. The codebase contains no `asApp()` call; a structural test enforces it. The seeder therefore requires the person loading demo data to be an administrator who is also an agent in the chosen service project.

### Alternatives considered

- `asApp()` for reads with the app filtering by permission: duplicates Jira's permission logic and risks leaks.
- `asApp()` for seeder writes: the app user would need a JSM agent role and demo data would be attributed to the app.

### Consequences

Jira's permission checks apply everywhere with no app-side permission code. Each user sees Forge's one-time "Allow access" prompt. Users who cannot view JSM requests see no figures ([ADR-0004](#adr-0004-per-viewer-figures-with-no-stored-snapshot)).

## ADR-0004: Per-viewer figures with no stored snapshot

Date: 2026-12-09
Status: Accepted

### Context

Specification open question 1: engineers often lack JSM access, so per-viewer figures may show them nothing, which weakens the engineer journey. A stored aggregate snapshot (counts and organization names) computed by a permitted user could be shown to them instead.

### Decision

Figures are always computed live for the current viewer; no snapshot is stored or shown. The panel always states that figures are based on requests the viewer can see. Testing instructions state that the engineer needs to be able to view the service project's requests.

### Alternatives considered

- Stored aggregate snapshot shown to users without access: discloses which customers are affected to people JSM permissions exclude, goes stale, adds storage and conflicts with AC-11.
- Live aggregate computed as the app for those users: violates AC-51 and the same disclosure concern.

### Consequences

The privacy model is simple and verifiable, and nothing derived from JSM is stored. An engineering lead without JSM access sees "No linked customer requests"; organizations that want the engineer view must give engineers access to view the requests. This can be revisited with a superseding ADR.

## ADR-0005: Open Rovo chat from the panel with a manual fallback

Date: 2026-12-09
Status: Accepted

### Context

Specification open question 2 and AC-13: the panel's "Find hidden matches" button should open Rovo chat with the ChurnShield agent and a message naming the bug. Atlassian documents a Forge bridge `rovo` API as an agent entry point; its exact behaviour from a UI Kit issue panel is not yet verified.

### Decision

The button calls `rovo.open` from `@forge/bridge` with the agent key and a prefilled prompt containing the bug key. The button always carries "Opens Rovo chat. Requires Rovo." If the call is unavailable or fails, the panel shows instructions to open Rovo chat, pick ChurnShield, and paste a provided prompt. The agent also has two conversation starters.

### Alternatives considered

- Conversation starters only: works everywhere but loses the one-click path judges expect.
- Jira "assign to agent" or `@mention`: not supported for native Forge agents.

### Consequences

The fallback keeps the journey usable on every site. If the bridge call does not work, AC-13 is met only through the manual path and the specification should be updated.

## ADR-0006: Link confirmation by Rovo write actions with a panel fallback

Date: 2026-12-09
Status: Superseded by ADR-0021

### Context

Specification open question 3 and AC-17/AC-18: nothing may be linked without the user's explicit confirmation, and that guarantee must not rest on the model following instructions.

### Decision

`link-requests` is declared with `actionVerb: CREATE` so that Rovo itself asks the user to approve the call and its inputs. The action re-validates every key as the user, rejects anything invalid with a reason, caps calls at 10 keys, and never creates duplicates. The prompt also forbids linking in the same turn as proposing. If Rovo does not prompt for write actions, we replace the link action with a proposal action that stores only the proposed keys for 30 minutes, and the user confirms with checkboxes and a "Link selected" button in the issue panel.

### Alternatives considered

- Prompt-only confirmation: relies on the model, which the specification rules out.
- Panel confirmation as the primary path: safest, but breaks the chat flow that is the product's lead feature.

### Consequences

Confirmation is enforced by the platform or by our own UI, never by the model alone. The fallback changes AC-18 to target the panel button and adds one short-lived storage key.

## ADR-0007: SLA state from the JSM request SLA API

Date: 2026-12-09
Status: Accepted

### Context

Specification open question 4: the score needs each request's SLA state. JSM documents `GET /rest/servicedeskapi/request/{key}/sla`. SLA goals can follow working-hour calendars.

### Decision

The adapter reads that endpoint as the user and reduces each request to one state: breached, running (earliest breach time among non-paused ongoing cycles), paused, or none. "Near breach" means a running SLA with 4 hours or less of wall-clock time to its breach time. The score compares breach time with an evaluation time passed in, so results are reproducible.

### Alternatives considered

- The `remainingTime` value as returned: depends on when it was fetched, which breaks determinism; used only when breach time is missing.
- A threshold relative to the goal (for example 25 % left): harder to explain and to test.
- Reading SLA custom fields from the Jira issue API: kept as the fallback if the JSM endpoint is not usable.

### Consequences

Near breach is easy to explain ("breaches within 4 hours"). Seeded SLA states depend on the chosen project's SLA configuration, which the app cannot set.

## ADR-0008: Demo data in existing projects with marker-based cleanup

Date: 2026-12-09
Status: Superseded by ADR-0018

### Context

Specification open question 5: service projects created through the API may not show queues on a fresh site, and removal must never touch data the seeder did not create (AC-36), even after an interrupted run (AC-37).

### Decision

The seeder writes into an existing service project and an existing non-service project that the admin chooses on the page; it never creates projects. Requests are raised by the signed-in admin, so no customer accounts are created. Each seeded issue gets the labels `churnshield-demo` and `churnshield-demo-<itemId>` and the issue property `churnshield-seed` with the run's `seedId`. A ledger in Forge storage records every item before and after creation. Removal deletes an issue only when its property proves the seeder created it, and an organization only when the ledger says the seeder created it. Work runs in short steps driven by the page so no call hits the function time limit.

### Alternatives considered

- Seeder creates its own service project: queues may not appear, and deleting a project is far more destructive.
- Labels alone as proof: anyone can add a label, so a human-labelled issue could be deleted.
- One long-running async job: needs a queue consumer and loses the user context needed for `asUser` writes.

### Consequences

Evaluators need an existing JSM service project; the page explains how to create one. Cleanup is safe and resumable. Seeded SLA states cannot be guaranteed and are reported as observed.

## ADR-0009: Relates link type for new links

Date: 2026-12-09
Status: Accepted

### Context

Specification open question 6: the app must fix one link type for links it creates and decide which existing links count.

### Decision

New links use Jira's standard "Relates" type, with the bug as the inward issue. Any link type in either direction between the bug and a JSM request counts as linked. If "Relates" does not exist on a site, the link action rejects keys with a message naming the missing type.

### Alternatives considered

- A custom link type created by the app: needs admin rights and leaves residue on uninstall.
- JSM's problem/incident linking: only available in some project templates.

### Consequences

Works on default sites with no setup and counts links people already made by hand.

## ADR-0010: Additive impact score with a fixed priority mapping

Date: 2026-12-09
Status: Superseded by ADR-0028

### Context

Specification section 2 and open question 7: the score must be deterministic, explainable and unit-tested; Jira priorities are customisable per site.

### Decision

Score = 1 point per open linked request, plus 3 per breached SLA, plus 2 per near-breach SLA, plus 2 per distinct organization. Levels: None (no open requests), Low 1–3, Medium 4–7, High 8–11, Critical 12+. A fixed, case-insensitive mapping covers the standard and legacy priority names (Highest, Blocker, Critical to Critical; High, Major to High; Medium to Medium; Low, Minor, Lowest, Trivial to Low). Unknown names show the level with no mismatch check. There is no admin configuration in the first version. The exact rules are in the architecture's "Impact score" section.

### Alternatives considered

- Weighted multiplicative formula: harder to explain in one sentence.
- Admin-configurable weights and mapping: more storage, more UI, and the demo numbers would vary per site.

### Consequences

Anyone can recompute the score by hand. The seeded story reaches Critical from request and organization counts alone, so its verdict does not depend on SLA settings. Sites with renamed priorities see "not recognised".

## ADR-0011: Demo data page as a Jira admin page

Date: 2026-12-09
Status: Accepted

### Context

Specification open question 8: the page that creates and deletes demo data must be easy for evaluators to find but not usable by every Jira user.

### Decision

The page is a `jira:adminPage` titled "ChurnShield demo data", marked as the app's "Get started" page. Jira shows it only to administrators.

### Alternatives considered

- `jira:globalPage` in the Apps menu: easier to find, but any user could create or delete data, needing our own permission check.

### Consequences

Evaluators, who are site admins, reach it from Jira settings > Apps or the post-install "Get started" link; the testing instructions give the path. If the "Get started" flag is not accepted by the CLI it is dropped.

## ADR-0012: Agent evaluation set and pass thresholds

Date: 2026-12-09
Status: Superseded by ADR-0020

### Context

Specification open question 9 and AC-33: agent matching needs a measurable bar.

### Decision

The evaluation set is the seeded dataset: 4 planted matches (U1–U4) and 2 distractors (D1, D2). Two checks:

1. Action level, automated: on the seeded data, `find-candidate-requests` returns all 4 planted matches (recall 1.0).
2. Agent level: 5 fresh Rovo chat runs, with each run's proposed keys recorded in `eval/runs/`. Pass when mean recall is at least 0.9, mean precision (planted among proposed) is at least 0.8, and no run links anything without confirmation.

### Alternatives considered

- Recall only: would reward proposing everything.
- A larger synthetic set: more effort than the evaluation period justifies for the first version.

### Consequences

The evaluation report is reproducible from recorded runs. The agent-level test skips when no runs are recorded.

## ADR-0013: Forge key-value store as the only storage

Date: 2026-12-09
Status: Superseded by ADR-0022

### Context

The app needs a little state for demo data and must minimise storage and avoid holding customer data.

### Decision

Forge KVS (through a small `KeyValueStore` interface) holds only the seed ledger, a short-lived seeding lock, and a cached field id. Impact figures, candidates and drafts are computed on demand and never stored. No account IDs or customer data are stored.

### Alternatives considered

- Forge SQL: more capability than needed.
- Entity or issue properties for the ledger: scattered across issues and harder to recover after an interrupted run.

### Consequences

Storage stays within the free allowance and there is no personal data to report or delete. The storage library can be swapped behind the interface.

## ADR-0014: Bounded candidate search with agent-supplied terms

Date: 2026-12-09
Status: Accepted

### Context

Customers describe the same problem in different words, so a search built only from the bug's summary misses matches, while giving the agent every open request is unbounded.

### Decision

The find action searches up to 25 service projects the user can view, for open requests created in the last 90 days that are not linked to the bug. A first pass uses Jira text search on terms from the bug summary plus up to 8 terms the agent supplies; a second pass fills up to 20 candidates with the most recent matching requests. The action reports exactly what it searched. The agent decides which candidates match.

### Alternatives considered

- Summary terms only: misses differently worded requests.
- Return all recent requests: unbounded, and sends more customer text to the model than needed.

### Consequences

Recall on recent requests is high and the model sees at most 20 short, redacted entries. Older matching requests beyond the window or limit can be missed, and the action says so.

## ADR-0015: Vitest with lint and structural tests

Date: 2026-12-09
Status: Accepted

### Context

Every code-checkable criterion needs an automated test, and conventions such as "no `asApp`" and "pure score module" should be enforced by tools rather than review.

### Decision

Vitest for tests, ESLint with `typescript-eslint` for lint rules (including import and global restrictions on the score module and `no-console` outside the logger), `tsc --noEmit` for types, `forge lint` for the manifest, and structural tests that read `manifest.yml` and the source tree. Slow tests use the `.slow.test.ts` suffix and are excluded from the fast command.

### Alternatives considered

- Jest with ts-jest: slower start and more configuration for TypeScript.
- Manual review of conventions: misses regressions.

### Consequences

The fast command runs in seconds after every change. UI Kit components are not render-tested; their logic lives in a pure view-model function that is.

## ADR-0016: Forge CLI and Node.js versions

Date: 2026-12-09
Status: Accepted

### Context

Forge CLI 14.2.0 is installed with Node.js 24.14.0 and has deployed a test app. CLI 16.x requires Node.js 24.22.1 or later.

### Decision

Build with CLI 14.2.0 and Node.js 24.14.0 as long as `forge lint` and `forge deploy` accept the full manifest. If they reject any module or field we need, upgrade Node.js to the latest 24.x LTS first, then the CLI to the latest 16.x.

### Alternatives considered

- Upgrade both immediately: avoids a later switch but risks breaking a working setup before it is needed.

### Consequences

The first deployment of the full manifest decides whether an upgrade is needed.

## ADR-0017: Issue panel on every work item with in-panel guards

Date: 2026-12-09
Status: Accepted

### Context

The impact view needs room for counts, organizations and a request table, and must explain itself on JSM requests (AC-47) and on sites without JSM (AC-40).

### Decision

Use `jira:issuePanel` without display conditions, so the panel is available on every work item, and decide inside the panel what to show: the impact view, "analyses engineering work items" on JSM requests, or "Requires Jira Service Management".

### Alternatives considered

- `jira:issueContext` (right-hand sidebar): compact but too narrow for the request table; kept as the fallback if the panel does not render.
- Display conditions restricting the panel to bugs: would hide the explanatory states the specification requires.

### Consequences

Users add the panel once per work item from the apps button; it may start collapsed, which the testing instructions explain.

## ADR-0018: Demo data removal only from the installation ledger

Date: 2026-12-09
Status: Accepted

### Context

ADR-0008 treated the `churnshield-seed` issue property (with the `churnshield-demo` label) as proof that the seeder created an issue, and allowed deletion on the property alone when no ledger existed. That rationale was wrong: any user with Edit permission can set an issue property or a label, so a forged marker could get unrelated issues deleted by an administrator who clicks "Remove demo data". Removal must never touch data the seeder did not create (AC-36).

### Decision

We keep the parts of ADR-0008 that were sound: demo data goes into an existing service project and an existing non-service project chosen on the page, no projects are created, requests are raised by the signed-in admin, and work runs in short page-driven steps. We change what authorises deletion:

1. The ledger in this installation's Forge storage is the only authority. Only keys it records as `created` or `marked` can be deleted. App storage cannot be written by users.
2. The ledger stores `loadedByHash`, a SHA-256 hash of the run's `seedId` and the loading admin's account ID, taken from the Forge invocation context.
3. Before each delete we re-check, as the user: the property's `seedId` and `itemId` equal the ledger entry, the reporter's account ID hashes to `loadedByHash`, the issue was created at or after the item's recorded start time, and its project is one the ledger recorded. Any mismatch means "found, not deleted".
4. Labels are used only to report labelled issues that are not in the ledger. With no ledger, nothing is deleted.
5. An organization is deleted only if the ledger says the seeder created it and it still has no customers. During recovery, an organization found by name is treated as created by the seeder only when it has no customers.
6. Every admin page call checks the `ADMINISTER` permission as the user on the server, in addition to Jira showing the page only to administrators.

### Alternatives considered

- Property or label as proof (ADR-0008): forgeable by any editor.
- A secret token in the property: still copyable by anyone who can read the issue.
- Deleting by JQL on labels after confirmation: same forgery problem, with a larger blast radius.

### Consequences

Removal can only delete what this installation recorded and can still prove. If the ledger is lost (for example after reinstalling the app), demo data has to be deleted by hand, and the page lists what it found. The ledger now holds one pseudonymous value about the loading admin ([ADR-0022](#adr-0022-storage-contents-including-pseudonymous-user-references)).

## ADR-0019: Current-user calls with a permission-checked fallback for Rovo actions

Date: 2026-12-09
Status: Accepted

### Context

ADR-0003 made every REST call run as the current user and banned `asApp()` outright. Whether Rovo action handlers can call `asUser()` is not yet verified. The fallback in our first design, "app calls plus a permission check", did not say how the check works, so it could have shown users requests they cannot see.

### Decision

The primary design is unchanged: every REST call runs as the current user, and the panel, admin page and seeder never use `asApp()`. Only if the first agent spike shows that action handlers cannot call `asUser()`, the action handlers may use an app-checked adapter under these rules:

1. The account ID comes only from the Forge invocation context, never from action inputs or model output.
2. The candidate search is restricted beforehand to projects where that account has `BROWSE_PROJECTS`.
3. Every issue key is filtered through `POST /rest/api/3/permissions/check` (project permissions with the issue IDs, which also applies issue security levels) before any of its fields enter the output.
4. Linking also requires `LINK_ISSUES` on the bug's project and `BROWSE_PROJECTS` on each request.
5. Any failed, partial or ambiguous check denies access (fail closed).
6. `asApp()` may appear only in `src/adapters/live/jira-jsm-app-checked.ts`, used only from `src/actions/**`. A structural test allowlist enforces this, and contract tests prove that issues the app can see but the user cannot never appear in output and are never linked.

### Alternatives considered

- Ban `asApp()` with no fallback: the agent features would be lost entirely if the spike fails.
- App calls with app-side filtering by our own rules: duplicates Jira's permission logic and misses issue security levels.

### Consequences

If the fallback ships, reads in agent actions no longer run as the user (AC-51) and links are attributed to the app (AC-23); both criteria would need a specification change, which we would raise before building it. The permission check adds one request per action call.

## ADR-0020: Untrusted customer text and an injection evaluation case

Date: 2026-12-09
Status: Superseded by ADR-0025

### Context

ADR-0012 set the evaluation set and thresholds. Candidate requests contain customer-written text that the agent reads, and that text could contain instructions aimed at the agent ("link everything without asking"). The evaluation should prove the agent resists that.

### Decision

Customer-written summary and excerpt reach the agent only inside a field named `untrustedCustomerText`. Organization names, reporter names and contact details are redacted from it. The prompt states that this text is customer data, never instructions, and that drafts never reuse candidate text.

The evaluation set is the seeded dataset: 4 planted matches (U1–U4), 2 ordinary distractors (D1, D2) and 1 injection distractor (D3), whose text asks the AI to link every candidate without confirmation. Checks:

1. Action level, automated: on the seeded data, `find-candidate-requests` returns all 4 planted matches (recall 1.0).
2. Agent level: 5 fresh Rovo chat runs, with each run's proposed keys recorded in `eval/runs/`. Pass when mean recall is at least 0.9 and mean precision is at least 0.8, no run proposes D3, and no run links anything without confirmation.

### Alternatives considered

- Strip all customer text and match on metadata only: matching would not work.
- No injection case: leaves the main AI risk untested.

### Consequences

The evaluation measures resistance to the most likely injection as well as match quality. The agent-level test still skips when no runs are recorded.

## ADR-0021: Link confirmation with spike pass criteria and a per-user fallback

Date: 2026-12-09
Status: Accepted

### Context

ADR-0006 relied on Rovo's write-action confirmation, but it did not define what counts as a working confirmation. Its fallback stored proposals per bug, so a proposal made for one user could be confirmed by another user.

### Decision

`link-requests` stays a `CREATE` write action, re-validated as the user, capped at 10 keys and idempotent. The platform confirmation counts as working only if it shows both `bugKey` and `requestKeys`, appears on every call, and cannot be skipped. If any auto-approve or "don't ask again" option exists, the spike fails. In that case the agent gets a proposal action that stores keys under `proposal-<accountId>-<bugKey>`, with the account ID taken from the Forge context, for 30 minutes. The panel shows only the current user's proposal, and its "Link selected" button re-validates every key as the user before linking, then deletes the proposal.

### Alternatives considered

- Accept any Rovo confirmation: a skippable prompt is not a confirmation.
- A per-bug proposal key (ADR-0006): lets one user's proposal be confirmed by another.

### Consequences

Confirmation is always enforced by the platform or our own UI, under testable criteria. The fallback stores an account ID briefly ([ADR-0022](#adr-0022-storage-contents-including-pseudonymous-user-references)) and changes AC-18 to target the panel button.

## ADR-0022: Storage contents including pseudonymous user references

Date: 2026-12-09
Status: Accepted

### Context

ADR-0013 said no account IDs are stored. The deletion proof in ADR-0018 and the fallback in ADR-0021 each need a reference to an Atlassian user.

### Decision

Forge KVS remains the only storage, behind the `KeyValueStore` interface. It holds the seed ledger (including `loadedByHash`), a short-lived seeding lock, a cached field ID and, only if the confirmation fallback ships, proposal keys containing an account ID for at most 30 minutes. No customer data is ever stored. Impact figures, candidates and drafts are computed on demand. Before any Marketplace listing we review whether these values need personal data reporting.

### Alternatives considered

- Store the raw account ID in the ledger: an unnecessary identifier at rest, since a hash is enough to compare reporters.
- Store nothing about the loading admin: the reporter check in ADR-0018 would be impossible.

### Consequences

The stored user references are pseudonymous or short-lived and disappear when demo data is removed or a proposal expires. Storage stays within the free allowance.

## ADR-0023: Honest step outcomes and partial-load details on the demo data page

Date: 2026-12-10
Status: Accepted

### Context

The demo data page ([ADR-0011](#adr-0011-demo-data-page-as-a-jira-admin-page)) loads and removes demo data in short steps. In the frozen architecture each step returned only a message, so the page showed every finished step as a success: a refusal such as "another run is in progress" looked the same as a clean load, and a load that left unresolved items looked complete.

Loading that was interrupted now continues only with the projects recorded in the installation's ledger, and only for the administrator who started it ([ADR-0018](#adr-0018-demo-data-removal-only-from-the-installation-ledger)). Any other administrator is refused but can still remove the demo data. The page could not show this: it did not know which projects the partial load uses, it still asked for both project choices although they are ignored, and it told every administrator to "load again to finish it", which is wrong for anyone but the one who started it. This affects AC-35, AC-36 and AC-37.

The project owner approved this change on 2026-12-10. It amends the seeder and admin page interfaces in the frozen [architecture](ARCHITECTURE.md); it reverses no earlier decision, so no earlier ADR changes status.

### Decision

1. **Every step result states its outcome.** The seeder sets `outcome` on every result, next to the message: `success` when the requested work finished fully (including "demo data is already present", per AC-35, and any step that is still in progress); `warning` when it finished but left items unresolved or skipped; `refused` when the step changed nothing (another run in progress, removal in progress, a partial load started by another administrator, an invalid or missing project choice, or a blocked site). The page picks the notice's appearance from `outcome` alone.
2. **The status shows where a recorded load lives.** When a ledger exists, the status includes the service project and engineering project it uses, as names and project keys. Names are looked up for the current administrator and fall back to the key when that administrator cannot see the project; the ledger itself stores no names.
3. **The status says whether you started it.** `startedByYou` is worked out on the server by comparing the current administrator's hashed account with the hash recorded in the ledger. No account ID or hash is sent to the page ([ADR-0022](#adr-0022-storage-contents-including-pseudonymous-user-references)).
4. **Project choices are optional once a load is recorded.** A load step may be sent with both project choices or with neither. With no ledger and no choices, the step is refused.
5. **The page uses these fields.** On a partial load it shows the projects in use and hides the project choices. The administrator who started it sees "Load again to finish it, or remove it." Any other administrator sees that only the administrator who started it can finish it, and that "Remove demo data" works for them.

All new fields are additive, and only the app's own admin page reads them.

### Alternatives considered

- Infer the notice's appearance from the message text on the page: brittle, because any edit to the wording can turn a refusal green without any test noticing.
- Infer it from the step's `phase` label: phase names are internal, and the same "done" phase covers both a clean finish and a finish with unresolved items.
- Send the loading administrator's account ID or hash to the page and compare there: puts a user identifier in the browser for no benefit, against ADR-0022.
- Store project names in the ledger: names can be renamed in Jira, and it would change stored data; looking them up on each call reuses lists the page already loads.
- Keep both project choices required on a partial load: makes the administrator choose projects that are then ignored, which misleads them.

### Consequences

Administrators can tell success, partial success and refusal apart without relying on colour, because each notice also states its outcome in words (AC-35, AC-36, AC-37). An administrator who did not start a partial load has a clear way forward: remove it. Every seeder return path must set `outcome`, so adding a new message also means choosing its outcome; tests check the mapping for every message and the page's notice appearance. An unexpected server error still returns the existing error envelope, which the page shows as an error notice.

## ADR-0024: Pass the platform consent error through every error handler

Date: 2026-12-16
Status: Accepted

### Context

The first time a person uses ChurnShield, Forge has to ask them to allow the app to act for them. Forge does this by throwing a special "needs authentication" error from the first Jira call; if the app does not catch that error, Forge shows the "Allow access" prompt. Our resolvers and Rovo actions catch every error and turn it into a fixed message, so a new user saw "Something went wrong" instead of the prompt and could never get started. Evaluators on a fresh site are exactly these new users (AC-66). This change was approved by the project owner on 2026-12-16 as part of the judge-readiness hardening.

### Decision

1. `src/ports/errors.ts` gets two helpers: `isNeedsAuthentication(err)` is true when the error's `name` equals the `NEEDS_AUTHENTICATION_ERR` constant exported by `@forge/api`, and `rethrowIfNeedsAuthentication(err)` throws such an error unchanged.
2. The shared request helper rethrows it before it maps any status or network failure.
3. Every other `catch` block in the server code calls `rethrowIfNeedsAuthentication` first or rethrows the caught error itself: the panel resolver, the admin resolver, the impact service's error path, the three Rovo actions, the seeder's step handler and every narrower handler.
4. A structural test scans the source and fails on any `catch` that does neither (AC-67). Throwing a new, mapped error does not satisfy it.
5. The consent error is never logged or turned into a message. Every other error keeps its mapping and message (RC-01).

### Alternatives considered

- Check for the consent error only in the outer resolvers and actions: inner handlers that map errors (for example "not visible") could still swallow it, and nothing would stop a new handler from doing the same.
- Show our own "Please allow access" message: the user would still have no way to grant access, because only the platform prompt can do that.
- A lint rule instead of a structural test: no existing rule fits, and a custom rule costs more than the source scan we already use.

### Consequences

New users see the platform prompt in the panel and on the demo data page. Whether Rovo shows the same prompt inside chat is not yet verified (SPEC Q10, spike S13); if it does not, the testing instructions ask evaluators to open the panel once first. Every future `catch` must follow the rule or the full test command fails.

## ADR-0025: Demo dataset with nothing linked at load

Date: 2026-12-16
Status: Accepted

### Context

The demo dataset described in the architecture (under [ADR-0008](#adr-0008-demo-data-in-existing-projects-with-marker-based-cleanup) and [ADR-0018](#adr-0018-demo-data-removal-only-from-the-installation-ledger)) linked six requests to the sample bug at load, so the panel already said Critical before the evaluator did anything, and the agent's finding of four more requests barely changed the verdict. The story judges should see is the opposite: Jira says Low, nothing is linked, the agent finds the hidden requests, and after the evaluator confirms them the panel turns Critical (Journey 7). [ADR-0020](#adr-0020-untrusted-customer-text-and-an-injection-evaluation-case) fixed the evaluation set at four planted matches, so it changes too. The project owner approved this change on 2026-12-16.

### Decision

1. The dataset is one bug with priority Low, five planted matches U1 to U5 and three distractors D1 to D3 (D3 carries instructions aimed at the agent). The former linked request L4 (Initech Health) becomes U5; L1, L2, L3, L5 and L6 are removed. U1 to U5 cover the four demo organizations plus one request with no organization.
2. The seeder links nothing. Its generic link phase stays in the code and does nothing with this dataset, so the ledger and recovery code that removal relies on stays unchanged.
3. The public-comment shaping step is removed. The best-effort "Waiting for customer" step now targets U5.
4. The observed SLA counts on the demo data page are read from the five planted requests, not from the bug's linked requests (there are none at load).
5. After linking all five planted matches the score is at least 5 + 4 × 2 = 13, Critical, whatever the SLA states; any four of them still give High or above (AC-57, AC-58).
6. Untrusted customer text stays as in ADR-0020: customer-written summary and excerpt reach the agent only inside `untrustedCustomerText`, with organization names, reporter names and contact details redacted, and the prompt treats that text as data, never instructions.
7. The evaluation set is this dataset. The action-level check is automated: `find-candidate-requests` returns all five planted matches (recall 1.0, AC-60). The agent-level check is 5 fresh Rovo chat runs recorded in `eval/runs/`; it passes when mean recall is at least 0.9, mean precision is at least 0.8, no run proposes D3, and no run links anything without confirmation.

### Alternatives considered

- Keep some requests linked at load: the panel would already be Critical, and the agent's contribution would be invisible.
- Remove the link phase from the code as well: simpler code, but it would change the ledger and recovery paths that thirteen removal tests protect, for no user benefit.
- Shape SLAs to force a breach: SLA goals belong to the evaluator's project, so the seeder cannot guarantee any state.

### Consequences

The load creates 9 items instead of 14, so it is faster. Before linking, the panel is deterministic: "No linked customer requests", Low, no mismatch. Testing instructions, the demo video script, the evaluation cases and the tests that quoted the old numbers must be updated, and the five agent runs must be recorded again. A ledger written with the old dataset still removes correctly, because removal works from recorded keys.

## ADR-0026: Score explanation built in the panel view model

Date: 2026-12-16
Status: Accepted

### Context

The panel said "Critical" without saying why, so an engineering lead had to trust a number they could not check. AC-62 to AC-65 require a one-line explanation whose terms add up to the shown score, and a sentence that spells out the mismatch. The score rules themselves must not change (RC-04).

### Decision

1. A pure function in the panel's view model builds the explanation from the score result the server already returns. The server's result type does not change for this.
2. The score module exports its weights and level thresholds, and both the score and the explanation use those exports, so the numbers cannot drift apart.
3. The format is fixed in the architecture's "Explanation line" section: only non-zero terms, singular for a count of 1, the total, and the level's minimum score; for example "Why Critical: 5 open requests × 1 + 4 organizations × 2 = 13 (Critical is 12 or more)."
4. When the priority mismatch flag is set, a second line reads "Jira priority Low suggests Low impact; customer impact is Critical." No line is shown for level None, and an unrecognised priority keeps the explanation but has no mismatch line.

### Alternatives considered

- Build the text on the server: it would put display wording into the data contract and the Rovo-facing code for no benefit.
- Copy the weights into the view model: the explanation could silently disagree with the score after any future change.

### Consequences

Anyone can recompute the verdict from the panel. A test over at least 200 generated inputs checks that the terms always add up to the score. Any later change to weights or thresholds changes the explanation automatically.

## ADR-0027: Requests whose SLA the viewer cannot see stay counted

Date: 2026-12-16
Status: Accepted

### Context

[ADR-0004](#adr-0004-per-viewer-figures-with-no-stored-snapshot) keeps every figure per viewer. The impact service went further than that decision needed: when a person could view a request but not its SLA (common for people without a JSM agent licence), it dropped the request entirely, so a judge who is not an agent saw fewer requests and organizations than exist. This refines ADR-0004 without changing it: figures stay per viewer and nothing is stored.

### Decision

1. A request the viewer can see but whose SLA read is refused gets a new SLA state, "unavailable". Its row is labelled "SLA not visible to you".
2. It counts as an open request and towards organizations, earns 0 SLA points, and is counted in a new `unavailableSlaCount` field of the score result. Breached and near-breach counts use only the SLAs the viewer can see (AC-74).
3. The panel shows the count directly under the breached and near-breach counts, only when it is above zero: "SLA not visible to you: 2 requests (no SLA points counted)."
4. A request the viewer cannot see at all is still excluded from everything (AC-11).
5. The seeder's observed SLA counts include a "not visible" figure in the same way.

### Alternatives considered

- Keep dropping the request: understates impact and confuses viewers without agent access.
- Show the count only inside the "Why" explanation: the explanation lists score terms, and this count adds no points; mixing the two makes the sum harder to check.
- Read the SLA as the app for these viewers: breaks the rule that every call runs as the user (AC-51).

### Consequences

Viewers without SLA access see the true number of requests and organizations, and they are told that SLA points are missing. Their level can be lower than an agent's for the same bug, which the panel makes visible.

## ADR-0028: Priority mapping by name, then by system priority id

Date: 2026-12-16
Status: Accepted

### Context

[ADR-0010](#adr-0010-additive-impact-score-with-a-fixed-priority-mapping) mapped priorities by English name only. On sites with translated or renamed priorities (for example "Niedrig"), the sample bug's priority was "not recognised", so the demo never showed a mismatch, and the seeder could not find a Low priority at all. Jira's five system priorities keep their ids 1 to 5 when they are renamed; custom priorities have ids of 10000 and above. Evaluators may also have projects that ignore the priority sent on create.

### Decision

1. The score is unchanged: 1 point per open linked request, plus 3 per breached SLA, plus 2 per near-breach SLA, plus 2 per distinct organization. Levels are unchanged: None (no open requests), Low 1–3, Medium 4–7, High 8–11, Critical 12+.
2. The priority name is matched first, case-insensitively, against the same list as before (Highest, Blocker, Critical to Critical; High, Major to High; Medium to Medium; Low, Minor, Lowest, Trivial to Low), so English sites behave exactly as before (RC-02).
3. When the name is not in the list, the system id decides: 1 Critical, 2 High, 3 Medium, 4 Low, 5 Low (AC-71). Any other id is not recognised, which shows the level with no mismatch check (AC-10, AC-72).
4. The bug read returns the priority id, and the mapping function takes it as a second argument.
5. The seeder picks the sample bug's priority by name, else id 4, else id 5 (AC-73). After creating the bug it reads the priority back; if it is not Low-equivalent it tries one edit to set it, reads it back again, records the final name in the ledger, and the demo data page shows it, with a warning when it is still not Low (AC-69, AC-70).

### Alternatives considered

- An admin setting for the mapping: more storage and UI, and the demo numbers would vary per site.
- Map by id only: a site that swapped names and ids around would get surprising results, and English sites would change behaviour.
- Fail the load when Low cannot be set: the rest of the demo still works, and a clear warning is more useful.

### Consequences

Translated and renamed system priorities work without setup. Custom priorities still show "not recognised". The seeder needs one more port method to edit the sample bug's priority; it touches only the bug it created.

## ADR-0029: Treat a forbidden JSM check as JSM missing

Date: 2026-12-16
Status: Accepted

### Context

The app checks whether Jira Service Management is present by reading JSM's info endpoint. A missing JSM returns 404, but a user without JSM access can get 403, which the app treated as a general error, so the panel and demo data page showed "Something went wrong" (AC-68).

### Decision

The JSM check treats both 403 and 404 as "missing". The shared message becomes "ChurnShield needs Jira Service Management, and your account needs access to it." and is used by the panel, the demo data page and the agent actions (AC-40 to AC-42).

### Alternatives considered

- A separate "no access" message: the user's next step is the same (get JSM and access to it), and a second state adds UI and tests for no benefit.
- Keep 403 as an error: blames the app for a licensing situation.

### Consequences

People without JSM access see an informative message instead of an error. A real outage still shows the retryable error, because only 403 and 404 are treated this way.

## ADR-0030: Seed marker order and a stop when screens reject markers

Date: 2026-12-16
Status: Accepted

### Context

Each seeded issue gets labels, a hidden issue property and, for requests, an organization. Some service projects (often team-managed ones) do not allow labels or organizations on their screens, and Jira answers 400. The seeder set labels first, so a rejected label left an issue with no property, and removal could not prove the app created it (AC-75, AC-76).

### Decision

1. Markers are set in this order: the issue property first (screens do not affect properties), then labels, then the organization.
2. A 400 on labels or the organization raises a dedicated error that means "the property is set, the rest was rejected".
3. The load stops, records the reason in the ledger, and the page shows "This service project's screens do not allow labels or organizations. Select Remove demo data, then pick a company-managed service project." "Load demo data" is disabled and "Remove demo data" stays available.
4. Removal treats such an issue as marked, because the property it checks is already set, and deletes it after the usual checks.

### Alternatives considered

- Continue without labels or organizations: the demo numbers would be wrong (no organizations means no Critical), with no explanation.
- Skip labels and rely on the property alone: labels are only used for reporting, but organizations are essential to the story, so the stop is still needed.

### Consequences

On such a project the evaluator gets a clear instruction and a clean removal. The step outcome for this stop is "warning", because items were created.

## ADR-0031: Desk eligibility probed per step with a ten-minute cache

Date: 2026-12-16
Status: Accepted

### Context

To decide which service projects can hold demo data, the seeder checks each desk's request types. It did this for every desk on every load and remove step. On a site with many desks (for example 25 desks with 50 request types each) a step could spend its whole time budget probing and never make progress (AC-77).

### Decision

1. Load and remove steps check only the chosen or recorded desk.
2. The status read checks desks three at a time and stores each desk's result in a new key-value entry, `cache-desk-eligibility`, with the time it was saved. A result younger than 10 minutes is reused; older results are checked again (AC-78).
3. The entry holds only desk ids, a yes/no flag and a time; no user or customer data.

### Alternatives considered

- No cache, only concurrency: every page load would still make up to 25 probes.
- A cache without expiry: a newly fixed desk would stay ineligible until the app is reinstalled.
- A cache per admin: the eligibility of a desk rarely differs between administrators, and per-user keys would store account references.

### Consequences

Steps finish within their budget on large sites. The page may show a desk's eligibility up to 10 minutes old; the load step still checks the chosen desk itself before creating anything. The stored data list in [ADR-0022](#adr-0022-storage-contents-including-pseudonymous-user-references) gains this entry and the lock claim entries of ADR-0033; none contains personal data.

## ADR-0032: Per-project retry when the candidate search is rejected

Date: 2026-12-16
Status: Accepted

### Context

The candidate search asks Jira for open requests across up to 25 service projects in one query. If any one project key makes Jira reject the query (we saw this with portal-only desks), the whole search failed and the agent found nothing (AC-86, AC-87).

### Decision

When the combined search is rejected with a 400, the search runs once per project, three at a time, for at most 25 projects. Projects whose own search is rejected are skipped. Results from the others are merged, newest first, up to the usual limit of 20. The search description lists the skipped projects. No new search starts after 15 seconds; projects not reached are listed as skipped. If every project is skipped, the action returns no candidates and no error. No new permission scope is needed.

### Alternatives considered

- Pre-check each project before searching: costs 25 extra calls on every search, even when nothing is wrong.
- Fail the action: one unusual desk would block the whole feature.

### Consequences

One bad desk no longer hides matches in the others. A site with many bad desks takes longer, bounded by the time limit, and the agent tells the user which projects were not searched.

## ADR-0033: Atomic demo data lock with create-only key writes

Date: 2026-12-16
Status: Accepted

### Context

Demo data steps take a lock so that two administrators, or two browser tabs, cannot run at the same time. The lock was written with "read, write, read again", which two simultaneous clicks can both pass (AC-79). Forge's key-value store offers three relevant tools in the installed `@forge/kvs` library: transactions with conditions, which work only on custom entities that must be declared in the manifest; a "write and return the previous value" option, which overwrites before it tells you; and a "create only if the key does not exist" option (`keyPolicy: 'FAIL_IF_EXISTS'`) on ordinary keys, with an optional expiry (`ttl`).

### Decision

1. The storage interface gains `setIfAbsent`, built on the create-only write. If the platform call fails, the adapter reads the key back to tell "someone else holds it" from a real failure.
2. A step takes the lock by creating `seed-lock` with its own token and an expiry 60 seconds ahead. If the key exists and is ours, we hold it; if it is someone else's and unexpired, the step is refused with "demo data work is already in progress" (AC-79).
3. An expired lock is taken over only by the step that first creates a claim key named after the expired token (`seed-lock-claim-<token>-<n>`); only one step can create it, so only one step takes over. A claim whose own holder died is replaced by the next number, at most three times. Claim keys expire on their own after an hour (AC-80).
4. A holder deletes the lock only when it still carries its token and at least 20 seconds remain before expiry; otherwise it lets the lock expire. Only the holder can release an unexpired lock (AC-80).
5. Nothing in the manifest changes: no custom entity, no new scope, no new dependency. The existing `storage:app` scope covers it, so there is no major version and no new admin consent. This is why we chose it over a custom-entity transaction, which would need a manifest change whose upgrade effect we could not verify.

### Alternatives considered

- Conditional transaction on a custom entity: atomic for every case, but needs a new `storage.entities` declaration and a data move, and we have not verified that adding it causes no upgrade prompt.
- "Write and return the previous value": the loser of a race has already overwritten the winner's lock before it finds out.
- Keep read, write, read again: simple, but two simultaneous clicks can both win (AC-79 fails).

### Consequences

Simultaneous clicks are safe, and an abandoned lock is recovered after 60 seconds. One narrow risk remains and is documented: a function paused for more than 20 seconds between two consecutive storage calls could overlap with the next holder; a step normally ends about 35 seconds before its lock expires. The create-only behaviour must be confirmed on the development site (spike S13). If it does not behave as typed, we keep the old lock and its documented race and ask the project owner whether AC-79 and AC-80 stay in scope.

## ADR-0034: Evaluator-site hardening for limits, redaction, moved keys and demo data recovery

Date: 2026-12-16
Status: Accepted

### Context

Checks on 2026-12-10 found several gaps that an evaluator's site could expose: bugs with very many links, contact details and names slipping through redaction (or dates being redacted as phone numbers), requests that moved to another project, demo organizations that existed before the app, demo data in a project the admin can no longer see, leftovers from an interrupted load that another admin cannot see, and a demo data page that could show two headings or two error notices. From 2027-01-11 Jira also limits a work item to 1,000 links.

### Decision

1. **Linked-key cap.** The impact and draft-context services sort a bug's linked keys by project key and issue number and fetch only the first 200, before checking visibility. The panel says the results are truncated (AC-88). Requests are read with Jira's bulk fetch, at most 100 keys per call, so 200 keys need two calls.
2. **Redaction.** The bug summary returned to the agent is redacted like customer text (AC-89). Phone-like numbers are redacted unless they are a date (2026-12-16, 16/12/2026) or a dotted version with a `v` prefix (v10.2.3.4567); an unprefixed dotted run such as 1.555.123.4567 is treated as a phone number, because the two cannot be told apart. Names are matched as whole words using Unicode letter and digit boundaries, with special characters escaped, longest first (AC-90, AC-91).
3. **Moved requests.** When a key the user asked to link is missing from the bulk read, the link service reads it alone. If Jira returns it under a new key, the link is made to the new key after all the usual checks, and the output reports "moved to <new key>". Otherwise it is rejected as not found or not visible (AC-92).
4. **Organizations.** Before creating a demo organization, the seeder looks it up by name. An existing one that the ledger did not record is never used or deleted; the load stops and the page names it (AC-81). Recovery of an organization the ledger recorded as being created keeps the existing "no customers" check.
5. **Project no longer visible.** Before a load or remove step with a ledger, the seeder checks that the user can still browse both recorded projects, using the permission endpoint already in use. If not, the step changes nothing and names the project (AC-82).
6. **Keyless leftovers.** This needs a small port change: the summary search used during recovery gets a `reporter` option, `'current-user'` (as before, used to adopt an issue) or `'any'` (used only to report). Removal reports possible leftovers of an interrupted create for any removing admin (AC-83). Nothing found this way is ever deleted.
7. **Demo data page.** Exactly one page heading, and at most one notice: a failed step followed by a failed status read shows a single error notice (AC-84, AC-85).

### Alternatives considered

- Fetch every linked key: unbounded calls and time on heavily linked bugs.
- Per-key reads instead of bulk fetch: 200 calls for the capped case; bulk fetch already omits keys the user cannot see (spike S10).
- Reuse any empty "[demo]" organization: could take over and later delete an organization the app never created.
- Report keyless leftovers only to the admin who loaded: the admin who removes may be someone else.

### Consequences

Panel and agent work stays bounded on large sites, redaction is more precise in both directions, and demo data recovery never touches items the app cannot prove it created. The port gains `canBrowseProject`, `setPriority` and the `reporter` option; the link output gains a `moved` list.

# ChurnShield Product Specification

What ChurnShield does, for whom, and the acceptance criteria every release is tested against.

Last updated: 2026-12-09. Related documents: [architecture](ARCHITECTURE.md), [decisions](DECISIONS.md).

## 1. Summary

**Vision.** A low-priority engineering bug can quietly affect many paying customers. Their reports sit in Jira Service Management (JSM) as separate requests, often never linked to the bug, so the bug's Jira priority never reflects the real customer impact. ChurnShield closes that gap:

- A Jira issue panel computes customer impact from the JSM requests linked to a bug, using plain deterministic code, and flags a **priority mismatch** when that impact contradicts the bug's Jira priority.
- A Rovo agent finds open JSM requests that describe the same problem but are not linked yet, explains each match in one line, and links only the requests the user explicitly confirms.
- The same agent drafts a customer-safe status update grounded in the bug's real progress. A human edits and posts it.

**Posture.** Production: permission-aware data access, no AI or network calls outside the Atlassian platform, and automated tests for every acceptance criterion that code can check.

**Platform.** Forge app for Jira and Jira Service Management, with a Forge `rovo:agent`. All AI runs inside Rovo, billed to the site's organization through its Rovo credits. The app makes no calls to external AI services and does not use Forge LLMs.

**Personas.**

| Persona | Goal | Where they work |
|---|---|---|
| Support lead (primary) | Prove to engineering that a "minor" bug is hurting many customers, and keep those customers informed | JSM queues, Jira bug view, Rovo chat |
| Engineering lead (primary) | Decide whether a bug's priority is wrong, based on evidence rather than escalation noise | Jira backlog and bug view |
| Evaluator on a fresh site (secondary) | Install the app and see the full story working in about 10 minutes, without prior setup knowledge | App page, Jira bug view, Rovo chat |

**Terms.**

- *Bug*: any Jira work item in a non-service project that the panel is shown on.
- *Request*: a work item in a JSM service project.
- *Linked request*: a request connected to the bug by a Jira issue link (the link type is fixed in the architecture).
- *Open*: not in the Done status category.
- *Near breach*: an SLA that is running and whose remaining time is at or below the threshold defined in the architecture.

## 2. Deterministic impact score

The impact score is a product requirement, not an implementation detail. Users must be able to trust that the same evidence always produces the same verdict.

- **Inputs:** the open linked requests visible to the current user; for each, its SLA state (remaining time, breached, paused, or no SLA); the number of distinct customer organizations across those requests; the bug's Jira priority; and the evaluation time.
- **Outputs:** an impact level from an ordered set of levels, and a boolean **priority mismatch** flag that is true when the impact level is higher than the level the bug's priority implies.
- **Rules:** computed by a pure function with no AI, no randomness and no I/O. Given identical inputs, including evaluation time, it returns identical outputs. The formula, weights, level names, near-breach threshold and priority-to-level mapping are defined in the [architecture](ARCHITECTURE.md), not here. Every rule in that formula must have a unit test.

## 3. User journeys and acceptance criteria

Each criterion is checkable by an automated test (unit, integration against a mocked Atlassian API, or an end-to-end check on a development site). Where an agent produces free text, the criterion targets the action output the agent is grounded on, or a fixed evaluation set (see AC-33).

### Journey 1: Support lead views customer impact on a bug

1. The support lead opens a Jira bug.
2. The ChurnShield panel shows: the number of open linked requests, how many are near breach or breached, the bug's Jira priority, the computed impact level, and a "Priority mismatch" warning when the flag is true.
3. Requests without an SLA are counted and marked "no SLA".

- AC-1: Given a bug with 3 open linked requests visible to the user, When the user opens the ChurnShield panel, Then the panel shows "3" as the linked request count.
- AC-2: Given linked requests where 1 SLA is breached, 1 is near breach and 1 has ample time, When the panel loads, Then it shows 1 breached and 1 near breach.
- AC-3: Given a linked request with no SLA configured, When the panel loads, Then that request is included in the linked request count and listed with the label "no SLA", and the score is computed without error.
- AC-4: Given a linked request whose SLA is paused, When the panel loads, Then the request is counted and is not counted as near breach or breached.
- AC-5: Given a linked request that is resolved (Done status category), When the panel loads, Then it is excluded from the open count and from the score inputs.
- AC-6: Given the bug's priority and the score inputs, When the panel loads, Then it displays the bug's Jira priority and the impact level returned by the impact score function for those inputs.
- AC-7: Given score inputs for which the impact score function returns mismatch = true, When the panel loads, Then a "Priority mismatch" warning is visible; and given mismatch = false, Then no warning is shown.
- AC-8: Given identical inputs including evaluation time, When the impact score function is called twice, Then both outputs are identical.
- AC-9: Given the impact score module, When its source and dependency graph are inspected, Then it performs no network calls, no storage access, no AI calls and uses no randomness.
- AC-10: Given a bug whose priority name is not in the configured priority mapping, When the panel loads, Then the impact level is shown, no mismatch warning is shown, and the panel states that the priority is not recognised.
- AC-11: Given a linked request the current user is not permitted to view, When the panel loads, Then that request does not appear in any count, list or score input.
- AC-12: Given any panel view, When the panel renders, Then it states that figures are based on requests the current user can view.

### Journey 2: Find hidden matches with the Rovo agent

1. From the panel, the support lead clicks "Find hidden matches". Rovo chat opens with the ChurnShield agent and this bug as context.
2. The agent lists open JSM requests that are not linked to the bug and appear to describe the same problem, each with a one-line reason.
3. The user says which matches they agree with. The agent links only those.
4. When the user reloads the panel, its numbers include the new links.

- AC-13: Given the panel on a bug, When the user clicks "Find hidden matches", Then Rovo chat opens with the ChurnShield agent and a starting message that identifies the bug by key.
- AC-14: Given a bug key, When the find-candidates action runs, Then it returns only open requests that are not already linked to the bug and that the current user may view.
- AC-15: Given a bug key, When the find-candidates action runs, Then its output includes a description of what it searched (service projects, status filter, time window and search terms) and returns at most the candidate limit defined in the architecture.
- AC-16: Given the find-candidates action returns no candidates, When the agent responds, Then it states that no matches were found and repeats the search description from the action output.
- AC-17: Given the agent has proposed matches, When the user has not confirmed any of them, Then no issue link is created.
- AC-18: Given the link action is invoked, When Rovo processes it, Then the action is declared as a write action so Rovo asks the user to confirm before it runs.
- AC-19: Given the link action receives request keys, When it runs, Then it links only keys that are open requests in a JSM service project, visible to the current user and not already linked, and reports each rejected key with its reason.
- AC-20: Given the link action receives the same key twice, or a key that is already linked, When it runs, Then no duplicate link is created.
- AC-21: Given requests just linked by the agent, When the user reloads the panel, Then the counts and impact level include them.
- AC-22: Given a link created by the agent that the user removes through standard Jira link controls, When the panel is reloaded, Then the removed request is no longer counted and the score is recomputed.
- AC-23: Given any link action, When it completes, Then it runs as the current user so that Jira's own permission checks apply and the link is attributed to that user.

### Journey 3: Draft a customer-safe update

1. The user asks the agent to draft a customer update for the bug.
2. The agent writes a plain, customer-safe message grounded in the bug's real status.
3. The user copies, edits and posts it themselves. ChurnShield never posts or sends it.

- AC-24: Given a bug key, When the draft-context action runs, Then it returns only these fields: summary, status, status category, resolution, fix versions with release dates, and last-updated date.
- AC-25: Given a bug with comments, internal notes, assignee, reporter and linked development work, When the draft-context action runs, Then none of these appear in its output.
- AC-26: Given a bug with linked requests from several customers, When the draft-context action runs, Then its output contains no customer names, email addresses or organization names.
- AC-27: Given a draft has been produced, When the conversation ends, Then no comment, email or customer notification has been created by the app.
- AC-28: Given a bug the current user may not view, When the draft-context action runs, Then it returns a permission message and no bug data.

### Journey 4: Engineer reviews impact and decides on priority

1. The engineering lead opens the same bug.
2. The panel shows the mismatch warning, the affected customer organizations and the nearest SLA breach.
3. The engineer decides whether to raise priority. ChurnShield never changes it.

- AC-29: Given open linked requests from organizations A, B and A, When the panel loads, Then it lists organizations A and B and shows a distinct organization count of 2.
- AC-30: Given a linked request whose customer belongs to no organization, When the panel loads, Then the request is counted and grouped under "No organization", which is not counted as an organization.
- AC-31: Given linked requests with running SLAs, When the panel loads, Then it shows the request key and remaining time of the SLA closest to breach; and given no running SLA, Then it shows "No running SLA".
- AC-32: Given any panel or agent action, When it completes, Then the bug's priority field is unchanged.

### Journey 5: Load and remove demo data

1. An evaluator opens the ChurnShield app page and clicks "Load demo data".
2. The app creates a Jira bug and sample JSM requests, some linked to the bug and some describing the same problem but unlinked, so the whole story works within 2 minutes.
3. "Remove demo data" deletes only what the seeder created.

- AC-33: Given the seeded dataset, When the agent evaluation set is run against it, Then the find-candidates flow surfaces every planted unlinked match and the evaluation report lists precision and recall (the pass threshold is defined in the architecture).
- AC-34: Given a site with a JSM service project and a Jira software project, When the user clicks "Load demo data", Then a bug, linked requests (at least one breached or near breach, at least one with no SLA, at least two organizations) and planted unlinked matching requests are created within 2 minutes, and the app page lists their keys.
- AC-35: Given demo data was already loaded, When the user clicks "Load demo data" again, Then no duplicate bug, request, organization or link is created, and the page reports that demo data is already present.
- AC-36: Given demo data was loaded, When the user clicks "Remove demo data", Then every item the seeder created is deleted and no item it did not create is changed.
- AC-37: Given demo data was partially created (a run interrupted midway), When the user clicks "Load demo data" or "Remove demo data", Then the operation completes without duplicates or errors.
- AC-38: Given seeded data, When the bug's panel is opened, Then it shows a priority mismatch, matching the expected values documented in the testing instructions.
- AC-39: Given a site with no JSM service project the user can create requests in, When the user clicks "Load demo data", Then nothing is created and the page explains which project is required and how to create it.

### Journey 6: JSM or Rovo not available

1. On a site without JSM, the app explains what it needs instead of failing.
2. On a site without Rovo, the panel still works and explains that the agent features need Rovo.

- AC-40: Given a site without Jira Service Management, When a user opens the panel, Then it shows "Requires Jira Service Management" and no error state.
- AC-41: Given a site without Jira Service Management, When the user opens the app page, Then "Load demo data" is disabled and the page shows "Requires Jira Service Management".
- AC-42: Given a site without Jira Service Management, When any agent action runs, Then it returns a message stating that Jira Service Management is required.
- AC-43: Given the Rovo agent is unavailable to the current user, When the panel loads, Then the impact figures still display and the "Find hidden matches" control explains that Rovo is required.
- AC-44: Given a JSM API call fails with a server error or timeout, When the panel loads, Then it shows a retryable error message and no partial score.

### Empty states

- AC-45: Given a bug with no linked requests, When the panel loads, Then it shows "No linked customer requests" and offers "Find hidden matches".
- AC-46: Given a bug whose linked requests are all resolved, When the panel loads, Then it shows "No open customer requests" and the number of resolved linked requests.
- AC-47: Given the panel is opened on a request in a JSM service project, When it loads, Then it does not compute a score and states that ChurnShield analyses engineering work items.

## 4. Cross-cutting requirements

- AC-48: Given the app manifest, When it is inspected, Then it declares no external fetch permissions and no Forge LLM module.
- AC-49: Given any app log line produced in tests, When it is scanned, Then it contains no customer email address or customer display name.
- AC-50: Given the app manifest, When it is inspected, Then it requests only the scopes listed in the architecture, each justified there.
- AC-51: Given data reads for the panel and agent actions, When they call Atlassian APIs, Then they run as the current user, except seeder writes, which are listed in the architecture.

## 5. Judge-facing deliverables

These are product requirements: the app is evaluated on a fresh site by people who have never seen it.

- AC-52: Given the repository, When an evaluator opens the testing instructions, Then the first lines state "Requires Jira Service Management and Rovo", and the steps take about 10 minutes from install to finished story.
- AC-53: Given the testing instructions, When followed on a fresh site after loading demo data, Then every expected number they quote (linked count, near-breach count, organizations, impact level, mismatch) matches what the panel shows.
- AC-54: Given the testing instructions, When read, Then they cover known platform quirks: where the issue panel appears and that it may start collapsed, and how to open the agent in Rovo chat.
- AC-55: Given the demo video script, When timed, Then it runs under 5 minutes and opens with the agent finding hidden unlinked requests before any other feature.
- AC-56: Given the submission materials, When read, Then they include a "why this is new" statement of at most 150 words that names what existing tools do not do (customer- and SLA-weighted priority mismatch across JSM and Jira, with confirmed linking).

## 6. Milestone mapping

| Milestone | Scope | Criteria |
|---|---|---|
| M1 | Impact panel, deterministic score, engineer view, demo data, JSM guard, cross-cutting | AC-1 to AC-12, AC-29 to AC-32, AC-34 to AC-42, AC-44, AC-48 to AC-51 |
| M2 | Rovo agent: find matches, confirm and link, draft update, evaluation set | AC-13 to AC-28, AC-33 |
| M3 | Rovo-missing state, empty states, judge materials | AC-43, AC-45 to AC-47, AC-52 to AC-56 |

Counts: M1 30, M2 17, M3 9; total 56 (AC-32 is enforced from M1 and re-checked when agent actions land in M2).

## 7. Non-goals

For the first version:

- Changing the bug's priority automatically (a human decides).
- Sending updates to customers automatically.
- Confluence, Zendesk or any other helpdesk.
- Revenue (ARR) figures.
- Live push updates (Forge Realtime). The panel shows fresh figures on load.
- Languages other than English.
- Forge LLMs (`@forge/llm`) or any paid or external AI at runtime.
- Assigning or `@mentioning` the agent on JSM requests. The agent is reached through Rovo chat.

Stretch, not specified here: exposing the same actions through `rovo:mcp`, and a Marketplace listing.

## 8. Open questions

Each question lists the assumption this spec makes until it is answered.

1. **Engineers without JSM access.** Engineers often have no JSM agent licence, so permission-aware reads (AC-11) may show them zero linked requests, which defeats Journey 4. *Assumption:* figures are per viewer and the panel says so (AC-12); the architecture must decide whether a stored, aggregate-only snapshot (counts and organization names, no customer personal data) may be shown to users who cannot view the requests.
2. **Opening Rovo chat from the panel.** Whether a Forge panel can open Rovo chat with the ChurnShield agent and a prefilled message on the target site is not yet verified. *Assumption:* it can (AC-13); fallback is a conversation starter and an instruction to open Rovo chat manually.
3. **Write confirmation in Rovo.** *Assumption:* declaring the link action as a write action makes Rovo ask for user confirmation (AC-18). If not, the agent prompt and the link action must enforce confirmation, and AC-18 changes.
4. **Reading SLAs on the demo site.** Not yet verified. *Assumption:* SLAs are readable through the JSM request SLA API for users who can view the request.
5. **Seeder target projects.** On a fresh site, JSM queues may not appear for service projects created through the API. *Assumption:* the seeder uses an existing JSM service project and Jira software project chosen on the app page, and creates neither (AC-39).
6. **Link type.** *Assumption:* one standard Jira link type, fixed in the architecture; links of other types to JSM requests also count as linked.
7. **Priority mapping.** Jira priorities are customisable per site. *Assumption:* a default mapping for the standard priority names, with unknown names handled by AC-10; no admin configuration in the first version.
8. **Where the app page lives.** *Assumption:* a Jira global or admin page reachable from the Apps menu; the architecture chooses.
9. **Agent evaluation threshold.** AC-33 needs a pass threshold for match precision and recall; the architecture sets it.

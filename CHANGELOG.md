# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- "Why <level>" line under the impact level that lists the non-zero score terms and the level's minimum, for example "Why Critical: 5 open requests × 1 + 4 organizations × 2 = 13 (Critical is 12 or more).", and a sentence on the mismatch ("Jira priority Low suggests Low impact; customer impact is Critical.").
- "SLA not visible to you" label and count for linked requests whose SLA the viewer cannot read; they still count as open and earn no SLA points.
- Direct link to the demo data page, documented next to the install link, and a step 0 in the testing guide on adding Jira Service Management on the Free plan and getting agent access.
- Jira issue panel that shows the customer impact behind a bug: open linked customer requests, affected organizations, nearest SLA breach, an impact level, and a "Priority mismatch" warning when the impact outranks the Jira priority.
- Impact score with one rule per level, computed from requests the viewer can see; the Jira priority field is never changed.
- Panel states for missing Jira Service Management, issues that are not engineering bugs, no linked requests, no open requests, errors with retry, and a refresh throttle.
- Demo data page for Jira administrators: loads a seeded bug, 5 matching customer requests, 3 unrelated requests and 4 organizations into chosen projects in budgeted steps, records what it created, recovers interrupted loads without duplicates, shapes SLA clocks, and removes only items it can prove it created.
- Rovo agent with three actions: find candidate customer requests (two-pass bounded search, redacted and marked as untrusted text), link requests after Rovo's confirmation card (each key re-validated as the user), and draft-context reads limited to an allowlist of fields with redaction.
- "Find hidden matches" button on the panel that opens Rovo chat with the ChurnShield agent, with a manual route when Rovo cannot be opened and a clear message when Rovo is not available.
- Agent evaluation set, scorer and recorded runs.
- Structural and privacy tests: manifest checks, `asApp` and import allowlists, domain purity, no priority edits, and scans of logs and fixtures for customer data.
- Evaluator testing guide, submission testing instructions, demo video script and "Why this is new" statement.

### Changed

- Demo data now starts with nothing linked: one sample bug with priority Low, 5 matching customer requests, 3 unrelated requests and 4 organizations. Linking the 5 matches in Rovo takes the panel from "No linked customer requests" to Critical with a "Priority mismatch" warning. A load takes 1–2 minutes.
- Testing guide, submission text, demo video script and README follow the new story; the published demo video runs 2:38: short slides on the problem and the idea, then the live demo starting on the empty panel.
- Renamed default Jira priorities are recognised by their system id; custom priorities show "not recognised" and no mismatch check is made.
- The demo data page shows the outcome of each step in words and colour (completed, completed with items to review, not completed), shows which projects a recorded load uses, and hides the project pickers once a load is recorded (ADR-0023).
- Demo data loads create, mark and link requests three at a time, bringing a full load to about a minute.
- Panel copy: readable evaluation time in UTC, "Not applicable" for requests with no remaining SLA time, and correct singular and plural counts.
- The empty panel points to "Find hidden matches", and the note about linked items left out of the figures shows in every panel state.
- Demo data page: a step refused because of the site's setup shows as a warning, real failures stay errors, the created requests are listed in key order as "Customer requests", and the subtitle describes the new demo story.
- Testing guide notes that site automation can resolve the demo requests, and how to start again.
- Privacy policy and terms name a support contact and the governing law (India).
- Testing guide explains how to link the demo requests by hand on a site without Rovo, and records the fresh-site walkthrough.
- README and submission text link the demo video (https://youtu.be/bRKzNqK5R6s).
- Demo data page status reads "Demo data is loaded." once data is loaded; "Demo data is already present." is kept for a second load that creates nothing.

### Fixed

- Jira's "Allow access" prompt now reaches the user in the panel, on the demo data page and from Rovo actions instead of an error message, and a missing or inaccessible Jira Service Management shows a plain message instead of an error.
- Resuming a partly loaded demo uses the projects recorded for that load, and only the administrator who started it can finish it; other administrators can still remove it.
- Removing demo data after an interrupted load first settles items whose creation was interrupted, so none are left behind unreported, and a demo organization that already exists is reused instead of duplicated.
- A delete refused by Jira permissions is reported as "found, not deleted" instead of being treated as already gone.
- Refusals and partial results on the demo data page no longer show as a success notice.

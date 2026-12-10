# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Jira issue panel that shows the customer impact behind a bug: open linked customer requests, affected organizations, nearest SLA breach, an impact level, and a "Priority mismatch" warning when the impact outranks the Jira priority.
- Impact score with one rule per level, computed from requests the viewer can see; the Jira priority field is never changed.
- Panel states for missing Jira Service Management, issues that are not engineering bugs, no linked requests, no open requests, errors with retry, and a refresh throttle.
- Demo data page for Jira administrators: loads a seeded bug, 13 customer requests and 4 organizations into chosen projects in budgeted steps, records what it created, recovers interrupted loads without duplicates, shapes SLA clocks, and removes only items it can prove it created.
- Rovo agent with three actions: find candidate customer requests (two-pass bounded search, redacted and marked as untrusted text), link requests after Rovo's confirmation card (each key re-validated as the user), and draft-context reads limited to an allowlist of fields with redaction.
- "Find hidden matches" button on the panel that opens Rovo chat with the ChurnShield agent, with a manual route when Rovo cannot be opened and a clear message when Rovo is not available.
- Agent evaluation set, scorer and recorded runs.
- Structural and privacy tests: manifest checks, `asApp` and import allowlists, domain purity, no priority edits, and scans of logs and fixtures for customer data.
- Evaluator testing guide, submission testing instructions, demo video script and "Why this is new" statement.

### Changed

- The demo data page shows the outcome of each step in words and colour (completed, completed with items to review, not completed), shows which projects a recorded load uses, and hides the project pickers once a load is recorded (ADR-0023).
- Demo data loads create, mark and link requests three at a time, bringing a full load to about a minute.
- Panel copy: readable evaluation time in UTC, "Not applicable" for requests with no remaining SLA time, and correct singular and plural counts.

### Fixed

- Resuming a partly loaded demo uses the projects recorded for that load, and only the administrator who started it can finish it; other administrators can still remove it.
- Removing demo data after an interrupted load first settles items whose creation was interrupted, so none are left behind unreported, and a demo organization that already exists is reused instead of duplicated.
- A delete refused by Jira permissions is reported as "found, not deleted" instead of being treated as already gone.
- Refusals and partial results on the demo data page no longer show as a success notice.

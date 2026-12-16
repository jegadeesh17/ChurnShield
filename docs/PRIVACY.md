# ChurnShield privacy policy

Last updated: 2026-12-16

This policy describes what ChurnShield ("the app"), a Forge app for Jira Cloud, reads, stores and shares. It was written by the developer of ChurnShield and is a statement of how the app behaves, not a legal certification of any kind.

## What the app reads

The app reads data only when someone uses it, and only as the signed-in Jira user, so Jira and Jira Service Management permissions decide what it can see. It reads:

- Jira work items and Jira Service Management requests: key, summary, description, status, priority, resolution, fix versions, dates and links.
- Customer organizations attached to requests, and request SLA timings.
- Service desks, request types and projects, to decide where demo data can be created.

This data is held in memory while one request is handled and is not stored by the app. The impact figures, candidate lists and drafts are computed each time and are never saved.

## What the app stores

The app stores data only in Forge storage, which Atlassian hosts for your site. It has no database, files or servers of its own. The stored items are:

| Key | What it holds | Kept until |
|---|---|---|
| `seed-ledger-v1` | The demo data ledger: a record of the sample work items, links and organization the app created when an administrator chose "Load demo data". It holds their keys and ids, the chosen project keys and service desk id, the state of each step, SLA counts observed on the sample requests, the sample bug's priority name, and `loadedByHash`: a SHA-256 hash of the loading administrator's Atlassian account ID combined with a random demo-data identifier. The hash cannot be turned back into the account ID. It is used only to check, when demo data is removed, that a sample issue was reported by the administrator who loaded it. | The administrator removes the demo data, or the app is uninstalled |
| `seed-lock` | A short-lived lock that stops two demo data steps running at once: a random token and an expiry time. | Deleted when the step ends; otherwise it expires after 60 seconds |
| `seed-lock-claim-<lock id>-<n>` | A short-lived entry used to take over a lock whose holder stopped: a random token and an expiry time. | Removed by Atlassian after 1 hour |
| `cache-org-field-id` | The id of the Jira "Organizations" field and the time it was saved, to avoid looking it up on every request. | Looked up again after 24 hours; removed on uninstall |
| `cache-desk-eligibility` | For each service desk id, a yes or no flag saying whether demo data can be created there, and the time it was checked. | Reused for 10 minutes, then checked again; removed on uninstall |

The sample work items created by "Load demo data" live in your Jira site, not in the app's storage. They carry the labels `churnshield-demo` and `churnshield-demo-<id>` and an issue property named `churnshield-seed`, and are deleted by "Remove demo data".

The app does not store customer names, email addresses, request text, organization names of real customers, or account IDs. The only value that relates to a person is the hashed `loadedByHash` described above. The app writes no customer data to logs either: its log lines use fixed messages and do not include names, emails, request text, account IDs or Jira response bodies.

## What leaves Atlassian

Nothing leaves Atlassian. The app makes no calls to outside services, has no external servers or remote backends, and uses no outside AI service. Its only network calls are to Jira and Jira Service Management APIs on your own site.

The app includes a Rovo agent. When you use it, the app returns data to Atlassian Rovo, which writes the answer: for finding hidden requests, the request key, date, status and request text with contact details and names removed; for drafting an update, the bug's summary (also redacted), status, resolution, fix versions with release dates, and last-updated date. Rovo processes that data under your organization's agreement with Atlassian and the Rovo terms that apply to your site. The app does not use any other AI.

## Selling and sharing

We do not sell or share data, and we receive none: the developer of ChurnShield has no access to your site's data or to the app's storage.

## Cookies and tracking

The app sets no cookies and has no analytics, advertising or tracking. It displays inside Jira and relies on Jira's own sign-in.

## Retention and deletion

- Demo data and its ledger stay until an administrator chooses "Remove demo data" on the ChurnShield demo data page. Removal deletes the sample work items, links and organization that the ledger records, then deletes the ledger, including `loadedByHash`.
- Cache entries and lock entries expire as shown in the table above.
- Uninstalling the app deletes its Forge storage. Sample work items that remain in Jira can be deleted with "Remove demo data" before uninstalling, or by deleting them in Jira.

To ask for deletion, remove the demo data and uninstall the app. For anything else, write to the contact below.

## Changes

If this policy changes, the "Last updated" date changes with it.

## Contact

SUPPORT_CONTACT_PENDING

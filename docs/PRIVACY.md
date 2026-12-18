# ChurnShield privacy policy

Last updated: 2026-12-18

This policy describes what ChurnShield ("the app"), a Forge app for Jira Cloud, reads, stores and shares. It was written by the developer of ChurnShield and is a statement of how the app behaves, not a legal certification of any kind.

## What the app reads

The app reads data only when someone uses it, and only as the signed-in Jira user, so Jira and Jira Service Management permissions decide what it can see. It reads:

- Jira work items and Jira Service Management requests: key, summary, description, status, priority, resolution, fix versions, dates and links.
- Customer organizations attached to requests, the display names of the requests' reporters (used only to remove those names from text; see below), and request SLA timings.
- Service desks, request types and projects, to decide where demo data can be created.

This data is held in memory while one request is handled and is not stored by the app. The impact figures, candidate lists and drafts are computed each time and are never saved.

## What the app stores

The app stores data only in Forge storage, which Atlassian hosts for your site. It has no database, files or servers of its own. The stored items are:

| Key | What it holds | Kept until |
|---|---|---|
| `seed-ledger-v1` | The demo data ledger: a record of the sample work items, links and organization the app created when an administrator chose "Load demo data". It holds their keys and ids, the chosen project keys and service desk id, the state of each step, SLA counts observed on the sample requests, the sample bug's priority name, and, if a load stopped, the reason and the name of the sample organization involved, and `loadedByHash`: a SHA-256 hash of the loading administrator's Atlassian account ID combined with a random demo-data identifier that is stored next to it. It is pseudonymous, not anonymous: someone who can read the app's storage and already knows an account ID could confirm whether it matches. It is used only to recognise the administrator who loaded the demo data, when a load is resumed and when demo data is removed. | The administrator removes the demo data, or the app is uninstalled |
| `seed-lock` | A short-lived lock that stops two demo data steps running at once: a random token and an expiry time. | Deleted when the step ends, unless it is about to expire; Atlassian removes it after at most 2 minutes |
| `seed-lock-claim-<lock token>-<n>` | A short-lived entry used to take over a lock whose holder stopped: a random token and an expiry time. | Removed by Atlassian after 1 hour |
| `cache-org-field-id` | The id of the Jira "Organizations" field and the time it was saved, to avoid looking it up on every request. | Looked up again after 24 hours; removed on uninstall |
| `cache-desk-eligibility` | For each service desk id, a yes or no flag saying whether demo data can be created there, and the time it was checked. | Reused for 10 minutes, then checked again; removed on uninstall |

The sample work items created by "Load demo data" live in your Jira site, not in the app's storage. They carry the labels `churnshield-demo` and `churnshield-demo-<id>` and an issue property named `churnshield-seed`, and are deleted by "Remove demo data".

The app does not store customer names, email addresses, request text, organization names of real customers, or account IDs. The only value that relates to a person is the hashed `loadedByHash` described above. The app writes no customer data to logs either: its log lines use fixed messages and may include a work item key, and do not include names, emails, request text, account IDs or Jira response bodies.

## What leaves Atlassian

Nothing leaves Atlassian. The app makes no calls to outside services, has no external servers or remote backends, and uses no outside AI service. Its only network calls are to Jira and Jira Service Management APIs on your own site.

The app includes a Rovo agent. When you use it, the app returns data to Atlassian Rovo, which writes the answer: for finding hidden requests, the bug's key and summary and, for each candidate request, its key, date, status and request text, with email addresses, phone numbers and the names of the requests' reporters and customer organizations removed on a best-effort basis; other names written in the text may remain; for drafting an update, the bug's summary (redacted in the same way), status, resolution, fix versions with release dates, and last-updated date. Rovo processes that data under your organization's agreement with Atlassian and the Rovo terms that apply to your site. The app does not use any other AI.

## Selling and sharing

We do not sell or share data. The developer cannot browse your Jira site or read the app's storage. The developer can see the app's operational logs in the Atlassian developer console, which record an event name, an error code, an HTTP status code, a count or duration and, for some errors, a work item key, along with the site the app is installed on. These logs contain no names, email addresses, request text or account IDs. Any new version of the app is limited to the permissions you approved at install.

## Cookies and tracking

The app sets no cookies and has no analytics, advertising or tracking. It displays inside Jira and relies on Jira's own sign-in.

## Retention and deletion

- Demo data and its ledger stay until an administrator chooses "Remove demo data" on the ChurnShield demo data page. Removal deletes the sample work items and sample organization that the ledger records (an organization that has customers, or an item the app cannot prove it created, is left in place and reported), then deletes the ledger, including `loadedByHash`.
- Cache entries and lock entries expire as shown in the table above.
- Uninstalling the app deletes its Forge storage. Sample work items that remain in Jira can be deleted with "Remove demo data" before uninstalling, or by deleting them in Jira.

To ask for deletion, remove the demo data and uninstall the app. For anything else, write to the contact below.

## Changes

If this policy changes, the "Last updated" date changes with it.

## Contact

Questions or requests about your data: email jegadeeshmsd@gmail.com.

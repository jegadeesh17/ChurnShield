# ChurnShield submission text

Text for the Codegeist 2026 submission form. Each section is pasted into one field.

Demo video: https://youtu.be/bRKzNqK5R6s (2:38, public on YouTube).

## Testing instructions

Requires Jira Service Management and Rovo

Install link:
https://developer.atlassian.com/console/install/96100143-14bf-4b07-80fd-f5fe4ddc2d92?signature=AYABeA17oyeMmIGSs9cWvNafqGsAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucByZzfVs0pxRzHMLiaLnUG5QAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDENHCd%2By1OIfliWjfgIBEIA7sX7EZrGOl%2BturzbMxykl2Ku%2Fz8GNo8%2BUXCKoNkzAXAC%2BhjmYEtBaxUa6FchM7cAHUjaPptATk5AAafgAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFg23A8a%2F6KR1zu9nd2SThLAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMLBArhP60KC%2BIcEo9AgEQgDtS0QtHWpp23ZT5jcin03zf72C8O6n2YJt1SHtt%2BzGMiATEqpLqfCTsv1v8ZCfuCmoQraQR0rpCU2XbngAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAXRV4p6gecmj6ngkHjDZz6sAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAzvrQZopfGd%2BDuxAAACARCAOxfGFxybrQI2zog4FtxZMGqD9rU%2BKTZxOVZnxj8KzYhxYc6qde8VtNcsij9AG0zv2%2Fsuf1LNI0l%2FubgcAgAAAAAMAAAQAAAAAAAAAAAAAAAAAKyDRauouNFmuB5ufDb0bhH%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKT90YTIoDwjITMUk540tqwUuTzYdcAFYfY2U6H4xtHJbhHlnlWA321QOhUSXJ9MA2eBBeOs4I2Hv1RGdg4lpR6A9o%3D&product=jira

Demo data page direct link (replace YOUR-SITE with your site name):
https://YOUR-SITE.atlassian.net/jira/settings/apps/get-started/96100143-14bf-4b07-80fd-f5fe4ddc2d92/ff911ce7-716f-4b09-a14f-8db480075a4b

You need a Jira Cloud site where you are a site administrator, with a JSM service project and a Jira software project already created. Total time: about 10 minutes. All names in the demo data are fictitious.

0. If the site has no Jira Service Management, add it (Atlassian Administration > Products, **Free** plan), and make sure your account is an agent on the service project you will use. ChurnShield needs Jira Service Management, and your account needs access to it.
1. Install the app from the link above and accept the "Allow access" prompt if Jira shows one. If the Rovo agent later reports an access problem, open the ChurnShield panel once, allow access, and try again.
2. Open the demo data page with the direct link above, or through Jira settings > Marketplace apps > Manage apps > **Take me there** (Connected apps), then ChurnShield > **...** menu > **Get Started**. This "ChurnShield demo data" page is not in the Apps sidebar. Pick your service project and your engineering project, then select **Load demo data**. It takes 1–2 minutes. The page then lists the sample bug (priority Low), 8 unlinked requests (5 that match the bug and 3 unrelated), 4 organizations and the observed SLA states. Nothing is linked yet.
3. Open the sample bug (its key is on that page). The ChurnShield panel is hidden until you open it and may start collapsed: select **View app actions** under the title, then **ChurnShield**.
4. Check the panel against the first set of expected values below.
5. In the panel select **Find hidden matches**. Rovo chat opens with the ChurnShield agent. If it does not, open Rovo chat manually, choose ChurnShield and type "Find hidden customer requests for bug" with your bug key. Usually the five planted requests; it may also list similar requests from your site; link only the demo ones. The agent links nothing yet.
6. Type the five keys the agent proposed (for example "Link ITS-1, ITS-2, ITS-3, ITS-4 and ITS-5", using your keys). Rovo shows a "Please review" card; select **Confirm selected**. Reload the panel and compare it with the second set of expected values.
7. In the same chat, type "Draft a customer update for" and your bug key. The draft has at most 150 words, names no customer and ends with "Review and edit before sending." Nothing is posted.
8. Back on the Get started page, select **Remove demo data** (about 1 minute). It deletes only what the app created.

**Expected panel values after step 3, before linking:** "No linked customer requests", Jira priority Low, no "Priority mismatch" warning.

**Expected panel values after step 6, after linking the 5 planted requests:** 5 open linked requests, 4 customer organizations plus 1 request with no organization, impact level Critical, "Priority mismatch" shown, Jira priority still Low. The panel explains the score: "Why Critical: 5 open requests × 1 + 4 organizations × 2 = 13 (Critical is 12 or more)." Linking only 4 of the 5 still gives High or higher and the mismatch.

The Breached and Near breach counts and the nearest SLA breach time come from your site's SLA goals and working hours. They are shown as "Observed SLA states" on the demo data page and differ between sites. With breached or near-breach SLAs the score is higher and the level stays Critical. The mismatch does not depend on them.

**Known limits:**

- Figures are per viewer: the panel counts only the customer requests the current user can view (the panel says so). If a user can view a request but not its SLA, the panel says "SLA not visible to you" and counts no SLA points for it.
- SLA states depend on the project's SLA goals; the demo data cannot force a breached SLA.
- Best with English default priority names. Renamed default priorities are recognised by their system id; a custom priority shows "not recognised" and no mismatch check.
- Drafts come from a language model. In 5 test drafts nothing from internal comments or assignees appeared, but 5 runs cannot rule out a rare slip, so read every draft before you use it.
- Full instructions with a checklist: https://github.com/jegadeesh17/ChurnShield/blob/main/docs/TESTING.md

## Why this is new

Jira shows a bug's priority, and Jira Service Management shows each customer request and its SLA. JSM's Similar requests panel lists recent requests with similar titles, and Marketplace apps rank issues by CRM deal value or find duplicate tickets. None of the tools we checked weighs the open requests linked to an engineering bug, their SLA state and the customers behind them against that bug's priority.

ChurnShield adds two things. First, a customer- and SLA-weighted priority mismatch across JSM and Jira: open requests, SLA state and distinct customer organizations are scored by a fixed, deterministic formula that the panel explains line by line, then compared with the bug's priority. Second, a Rovo agent finds open requests that describe the same problem in different words but are not linked, and links only the ones a person confirms. It never changes priority.

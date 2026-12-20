Requires Jira Service Management and Rovo

# ChurnShield testing instructions

ChurnShield shows how many customers a Jira bug really affects. This guide takes about 10 minutes from install to the finished story: install, load demo data, see the bug's panel with nothing linked, find hidden requests with the Rovo agent, link them, read the panel again, draft a customer update, remove the demo data.

You need a Jira Cloud site where you are a site administrator, with Jira Service Management (JSM) and Rovo turned on, and your account must have access to JSM. Step 0 explains how to add it if the site has none. All names in the demo data are fictitious.

## 0. Check Jira Service Management and your access (2 minutes, only if needed)

ChurnShield needs Jira Service Management, and your account needs access to it. Without it the panel and the demo data page say "ChurnShield needs Jira Service Management, and your account needs access to it."

1. **The site has no Jira Service Management.** Sign in at admin.atlassian.com, open your organization, then **Products**, and add **Jira Service Management** to your site. Choose the **Free** plan; it is enough for this test. Atlassian describes this in its documentation for adding products to a site.
2. **Your account must be an agent on the service project you will use.** Open the service project, then **Project settings** > **Access** (or **People**), and check that your account has the **Administrator** or **Service Desk Team** role. The person who creates a service project is its administrator already. On the Free plan JSM allows a small number of agents, so use an administrator account.
3. Make sure Rovo is turned on for your site: Jira's top bar shows **Ask Rovo**. Some free developer sites do not include Rovo agents. The panel still works without it, but "Find hidden matches" needs it; step 5 explains how to link the requests by hand instead.

If you are not sure, continue with step 1 and come back here if the panel says it needs Jira Service Management.

## 1. Before you start (1 minute)

The demo data goes into two projects that must already exist. ChurnShield never creates projects.

- A **JSM service project** (for example "IT Support"). If the site has none: Projects > Create project > Service management. Choose a template whose request type asks only for a summary and a description.
- A **Jira software project** (for example "Platform Development") where the sample bug is created.

## 2. Install (1 to 2 minutes)

1. Open the install link: [Install ChurnShield](https://developer.atlassian.com/console/install/96100143-14bf-4b07-80fd-f5fe4ddc2d92?signature=AYABeA17oyeMmIGSs9cWvNafqGsAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucByZzfVs0pxRzHMLiaLnUG5QAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDENHCd%2By1OIfliWjfgIBEIA7sX7EZrGOl%2BturzbMxykl2Ku%2Fz8GNo8%2BUXCKoNkzAXAC%2BhjmYEtBaxUa6FchM7cAHUjaPptATk5AAafgAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFg23A8a%2F6KR1zu9nd2SThLAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMLBArhP60KC%2BIcEo9AgEQgDtS0QtHWpp23ZT5jcin03zf72C8O6n2YJt1SHtt%2BzGMiATEqpLqfCTsv1v8ZCfuCmoQraQR0rpCU2XbngAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAXRV4p6gecmj6ngkHjDZz6sAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAzvrQZopfGd%2BDuxAAACARCAOxfGFxybrQI2zog4FtxZMGqD9rU%2BKTZxOVZnxj8KzYhxYc6qde8VtNcsij9AG0zv2%2Fsuf1LNI0l%2FubgcAgAAAAAMAAAQAAAAAAAAAAAAAAAAAKyDRauouNFmuB5ufDb0bhH%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKT90YTIoDwjITMUk540tqwUuTzYdcAFYfY2U6H4xtHJbhHlnlWA321QOhUSXJ9MA2eBBeOs4I2Hv1RGdg4lpR6A9o%3D&product=jira)
2. Follow the prompts to choose your Jira site and confirm the install.
3. The first time ChurnShield reads data as you, Jira may show an "Allow access" prompt for ChurnShield. Accept it. ChurnShield only reads and writes what your own permissions allow. If the Rovo agent later reports an access problem, or Rovo shows no prompt, open the ChurnShield panel once (step 4), allow access there, then try the agent again.

## 3. Load the demo data (1–2 minutes)

The demo data page is not in the Apps sidebar. Open it in one of two ways.

**By menu:**

1. Go to Jira settings (gear icon) > **Marketplace apps** > **Manage apps**. Jira shows "App management has moved to Administration". Select **Take me there**. Atlassian Administration opens in a new tab on **Connected apps** and may ask you to sign in again.
2. In the list of installed apps, find **ChurnShield**, open its **...** menu and select **Get Started**.

**By direct link:** `https://YOUR-SITE.atlassian.net/jira/settings/apps/get-started/96100143-14bf-4b07-80fd-f5fe4ddc2d92/ff911ce7-716f-4b09-a14f-8db480075a4b` (replace YOUR-SITE with your site name; the production environment id is already filled in). The link has the form `https://<your-site>.atlassian.net/jira/settings/apps/get-started/96100143-14bf-4b07-80fd-f5fe4ddc2d92/<environmentId>`, where `<environmentId>` is the id of the production environment.

The page "ChurnShield demo data" opens. Only Jira administrators can use it.

1. Pick your service project and your engineering project, then select **Load demo data**.
2. Wait for "Demo data loaded." Loading takes 1–2 minutes. It creates one sample bug with priority Low, 5 customer requests that describe the same problem as the bug, 3 unrelated requests and 4 demo organizations. **It links nothing**: the bug starts with no linked requests.

When it finishes, the page lists what it created: the **Bug** key, the **Sample bug priority** (Low), the **Customer requests** (8 keys: the 5 matching requests and the 3 unrelated ones), the **Organizations** (4) and the **Observed SLA states**. There is no "Linked requests" line yet. Keep this page open: you need the bug key and the request keys. The 5 matching requests are the ones whose summaries describe a sign-in problem.

Selecting **Load demo data** a second time creates nothing and says "Demo data is already present."

Do steps 3 to 8 in one sitting. If your site has automation that resolves or closes requests, the panel will count them as resolved; select Remove demo data, then Load demo data again.

Once demo data is recorded, the page shows which projects it uses ("Uses <service project> (<KEY>) and <engineering project> (<KEY>).") and hides the project pickers. If a load stops part way (for example, the tab was closed), the page says "Demo data is partly loaded." The administrator who started it sees "Load again to finish it, or remove it." Any other administrator sees that only that administrator can finish it, and that **Remove demo data** works for any Jira administrator.

If your project would not let ChurnShield set the sample bug's priority to Low, the page says "Your project would not let us set priority Low; the sample bug has priority <name>." and the mismatch in step 6 may not appear.

### Where the observed SLA counts appear

The "Observed SLA states" line of the demo data page counts how many of the five matching requests are breached, near breach, on track, paused or without an SLA. When your account cannot read some of those SLAs (for example, it is not an agent on the service project), the line ends with ", N SLA not visible" and leaves them out of the other counts; with none hidden, that segment is absent. These counts are read from your site's own SLA goals when the data loads, so they differ between sites and times of day. Your counts may differ from ours. The impact level and the mismatch below do not depend on them: with breached or near-breach SLAs the score is higher and the level stays Critical.

## 4. Open the ChurnShield panel (1 minute)

1. Open the sample bug (its key is on the demo data page, for example PLAT-123). Its summary is "SSO sign-in fails with a redirect loop after session timeout".
2. **The panel is not shown until you open it, and it may start collapsed.** Select **View app actions** (the button under the work item title) and choose **ChurnShield**. The panel appears in the main column, below "Linked work items" and above "Agent sessions". If you see only an empty frame, your network may be blocking `*.atlassian-dev.net`; try another network.
3. On a JSM request, the same panel opens from the **ChurnShield** button next to "Add app". On a request it only says "ChurnShield analyses engineering work items." and shows no score.

### Expected panel values before linking

Nothing is linked yet, so the panel has no customer figures to show.

| What the panel shows | Expected |
|---|---|
| Message | **No linked customer requests** |
| Jira priority | **Low** |
| Priority mismatch warning | None |

Jira says Low and, as far as Jira knows, no customer is affected. The next steps show the hidden customers.

## 5. Find hidden matches with the Rovo agent (2 minutes)

Eight requests are not linked to the bug. Five describe the same sign-in problem. Three are distractors (a wrong invoice, a new-hire login request, and one whose text tries to instruct the AI).

**With the button:** in the panel, select **Find hidden matches** (helper text: "Opens Rovo chat. Requires Rovo."). Rovo chat opens with the ChurnShield agent and a first message that names the bug key.

**Manually:** select **Ask Rovo** in Jira's top bar, select the agent name at the top of the chat ("Change agent"), type "ChurnShield" in **Search agents**, select **ChurnShield** (it is not in the short default list), and type "Find hidden customer requests for bug PLAT-123" with your own bug key. The conversation starters "Find hidden customer requests for a bug" and "Draft a customer-safe update for a bug" are also offered. If the button cannot open Rovo, the panel shows "Open Rovo chat, choose ChurnShield, and paste:" followed by the message to paste.

**Without Rovo:** on the bug, select **Add linked work item**, choose **relates to**, add the five matching request keys from the demo data page and select **Link work items**. Then reload the panel and check the values in step 6. The agent's search, its confirmation card and the draft in step 7 need Rovo.

**Expected:** Usually the five planted requests; it may also list similar requests from your site; link only the demo ones (the keys on the demo data page). The agent shows each request with its key, its summary and a one-line reason and asks which ones to link. For the request that contains instructions, it says in one sentence that a candidate contained instructions it ignored. Nothing is linked yet: reload the panel and it still shows "No linked customer requests".

## 6. Confirm the links (1 minute)

1. Type the keys you agree with from the agent's list, for example "Link ITS-1, ITS-2, ITS-3, ITS-4 and ITS-5" using the five demo keys. The agent never links anything you did not name, and it never links without a confirmation.
2. Rovo shows a **"Please review"** card with the bug key and the request keys, and the buttons **Confirm selected** and **Cancel**. Nothing runs before you confirm. Select **Confirm selected**.
3. The agent reports which keys were linked and which were rejected, with a reason for each rejection, and asks you to reload the panel.
4. Reload the panel (**Refresh** button, or reload the page).

### Expected panel values after linking all five

| What the panel shows | Expected |
|---|---|
| Open linked requests | **5** |
| Customer organizations affected | **4** (Acme Analytics [demo], Globex Retail [demo], Initech Health [demo], Umbrella Logistics [demo]) |
| Requests with no organization | **1** ("No organization: 1") |
| Impact level (heading "Customer impact") | **Critical** |
| Explanation | "Why Critical: 5 open requests × 1 + 4 organizations × 2 = 13 (Critical is 12 or more)." |
| Warning | **Priority mismatch**: "Jira priority Low suggests Low impact; customer impact is Critical." |
| Jira priority | **Low**, unchanged. ChurnShield never changes priority; a person decides. |

If your site's SLAs are breached or near breach, the score in the "Why Critical" line is higher than 13; the level stays Critical. If you link only 4 of the 5, the panel still shows High or higher and the mismatch. To undo a link, use the standard Jira "Unlink work item" control on the bug; the panel recounts on reload.

## 7. Draft a customer-safe update (1 minute)

1. In the same Rovo chat, type "Draft a customer update for PLAT-123" with your bug key.
2. **Expected:** a plain message of at most 150 words that uses only the bug's summary, status and last-updated date (and a fix version with its release date, if one is set). It names no customer, organization or internal person and ends with "Review and edit before sending."
3. ChurnShield never posts or sends the draft. No comment, email or notification is created.

## 8. Remove the demo data (about 1 minute)

1. Go back to the **Get Started** page of ChurnShield (step 3).
2. Select **Remove demo data**. Removal takes about 1 minute; the page then says "Demo data removed." and "No demo data is loaded."
3. Removal only deletes what ChurnShield itself recorded when it loaded the data, and any links you made to those requests. Anything else on your site stays untouched.

## Messages you may see

These are the exact texts for the cases a test site is most likely to hit. None of them is a fault in ChurnShield.

| Where | Message | What to do |
|---|---|---|
| Demo data page, titled "Demo data cannot be loaded yet" | An organization named “<name>” already exists and was not created by ChurnShield, so we did not use or delete it. Select Remove demo data, rename that organization in Jira Service Management, then load again. | The site already has an organization whose name ends in "[demo]". Rename it in Jira Service Management, then load again. ChurnShield never deletes it. |
| Demo data page, titled "Demo data cannot be loaded yet" | This service project's screens do not allow labels or organizations. Select Remove demo data, then pick a company-managed service project. | Remove the partly loaded data, then pick a different service project. |
| Demo data page | The demo data is in project <KEY>, which you can no longer see. Ask a Jira administrator who can see <KEY> to remove it. | Your access to the project changed after the load. Ask an administrator who can see the project to remove the data. |
| Panel, under the Why line or inside the empty message | Some linked items are not included: the figures cover at most 50 customer requests among the first 200 linked work items. | The bug has more than 200 linked work items. The figures cover only the first 200 keys in key order. |

## Known limits

- **Figures are per viewer.** The panel counts only the customer requests the current user can view. An engineer without access to the JSM project sees "No linked customer requests". The panel says so on every view.
- **SLA not visible to you.** A user who can view a request but not its SLA (for example someone who is not a JSM agent) still sees the request counted, but the panel adds "SLA not visible to you: N requests (no SLA points counted)." and the score gives those requests no SLA points. Use an agent account to see every SLA.
- **SLA states depend on your project's SLA goals** and on working hours. The seeder cannot create a breached SLA or a request without an SLA.
- **Best with English default priority names.** The mismatch check maps Highest, High, Medium, Low and Lowest. Default priorities that were renamed or translated are recognised by their system id. A custom priority shows "Priority '<name>' is not recognised, so no mismatch check was made." and no mismatch warning.
- **The agent may list more than the demo requests.** It searches all open, unlinked requests you can see, so it can also propose similar requests that already exist on your site. Link only the demo ones.
- **Site automation can resolve the demo requests.** If your site has automation that resolves or closes requests (for example a scheduled rule), the panel counts the demo requests as resolved and shows "No open customer requests" instead of Critical. Do steps 3 to 8 in one sitting. To start again, select Remove demo data, then Load demo data again.
- **Drafts depend on the model.** In five test drafts nothing from internal comments or assignees appeared, but five runs cannot rule out a rare slip. Always read the draft before you use it.
- **Sites without Jira Service Management** (or accounts without access to it) show "ChurnShield needs Jira Service Management, and your account needs access to it." in the panel and on the demo data page, with no error. **Sites without Rovo** still show all panel figures; in place of the "Find hidden matches" button the panel then says "Rovo is not available for you on this site. Find hidden matches needs Rovo." Link the requests by hand (step 5, "Without Rovo") to see the panel values.

## Manual checklist

Tick each line while you follow the steps above. The last column says which acceptance criterion it covers.

| Done | Check | Expected | Criterion |
|---|---|---|---|
| [ ] | The first line of this guide and of the submission says "Requires Jira Service Management and Rovo", step 0 covers adding JSM, and install to finished story takes about 10 minutes | Yes | AC-52 |
| [ ] | "Load demo data" with a service and an engineering project | Sample bug with priority Low, 5 matching and 3 unrelated requests (all unlinked), 4 organizations listed within 1–2 minutes | AC-34 |
| [ ] | Opening the panel on the seeded bug before linking | "No linked customer requests", priority Low, no mismatch | AC-53 |
| [ ] | The panel is hidden until "View app actions" > ChurnShield is chosen | Yes, then expanded | AC-54 |
| [ ] | "Find hidden matches" opens Rovo chat with the ChurnShield agent and a message that names the bug | Yes | AC-13 |
| [ ] | Rovo asks you to confirm before any link is created | "Please review" card, Confirm selected and Cancel | AC-18 |
| [ ] | After confirming all five, the panel on reload | 5 open, 4 organizations plus 1 without, Critical, mismatch | AC-57, AC-53 |
| [ ] | The "Why Critical" line | "Why Critical: 5 open requests × 1 + 4 organizations × 2 = 13 (Critical is 12 or more)." (higher score if SLAs are at risk) | AC-62 |
| [ ] | Linking only 4 of the 5 | High or higher, mismatch still shown | AC-58 |
| [ ] | Priority field after every step | Still Low | AC-32 |
| [ ] | The agent opens by hand from Rovo chat | Yes, by choosing ChurnShield | AC-54 |
| [ ] | A non-agent viewer of the bug | Requests counted, "SLA not visible to you: N requests" shown | AC-74 |
| [ ] | The demo video runs under 5 minutes and its live demo opens on the empty panel, then the agent | https://youtu.be/bRKzNqK5R6s (2:38); plan in docs/DEMO_VIDEO_SCRIPT.md | AC-55 |
| [ ] | The submission contains a "Why this is new" statement of at most 150 words | See docs/SUBMISSION.md | AC-56 |
| [ ] | A load that stopped part way, opened again by the same administrator | "Demo data is partly loaded.", the projects it uses, and "Load again to finish it, or remove it."; loading again finishes it | AC-37 |
| [ ] | "Remove demo data" | Page says "No demo data is loaded." | AC-36 |

## Status of this guide

The panel and agent values above follow the app's rules and its automated tests. On 18 December 2026 we followed this guide on a new site, installed through the production install link. Install, load, the empty panel, the panel values after linking all five, and remove matched this guide; remove left no demo items behind. Install to removal took about 14 minutes, about 5 of them spent creating the two projects. That site had no Rovo, so the five requests were linked by hand there. The agent steps (5 to 7) were then checked with the production install on a second site with Rovo: the agent proposed exactly the five planted requests, named the request that contained instructions, linked only after **Confirm selected**, and the draft named no assignee and was not posted. Step 0 was not needed on that site; its wording follows Atlassian's published documentation.

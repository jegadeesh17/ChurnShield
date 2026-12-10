Requires Jira Service Management and Rovo

# ChurnShield testing instructions

ChurnShield shows how many customers a Jira bug really affects. This guide takes about 10 minutes from install to the finished story: install, load demo data, find hidden requests with the Rovo agent, link them, read the panel, draft a customer update, remove the demo data.

You need a Jira Cloud site where you are a site administrator, with Jira Service Management (JSM) and Rovo turned on. All names in the demo data are fictitious.

## 1. Before you start (1 minute)

The demo data goes into two projects that must already exist. ChurnShield never creates projects.

- A **JSM service project** (for example "IT Support"). If the site has none: Projects > Create project > Service management. Choose a template whose request type asks only for a summary and a description.
- A **Jira software project** (for example "Platform Development") where the sample bug is created.

## 2. Install (1 to 2 minutes)

1. Open the install link: INSTALL_LINK_PENDING
2. Follow the prompts to choose your Jira site and confirm the install.
3. The first time ChurnShield reads data as you, Jira may show an "Allow access" prompt. Accept it. ChurnShield only reads and writes what your own permissions allow.

## 3. Load the demo data (about 1 minute)

The demo data page is not in the Apps sidebar. Open it like this:

1. Go to Jira settings (gear icon) > **Marketplace apps** > **Manage apps**. Jira shows "App management has moved to Administration". Select **Take me there**. Atlassian Administration opens in a new tab on **Connected apps** and may ask you to sign in again.
2. In the list of installed apps, find **ChurnShield**, open its **...** menu and select **Get Started**. The page "ChurnShield demo data" opens in another tab. Only Jira administrators can use it.
3. Pick your service project and your engineering project, then select **Load demo data**.
4. Wait for "Demo data loaded." Loading creates the bug, 13 customer requests and 4 demo organizations. It took 51 seconds on our development site.

When it finishes, the page lists what it created: the **Bug** key, the **Linked requests** (6), the **Unlinked requests** (7), the **Organizations** (4) and the **Observed SLA states**. Keep this page open: you need the bug key and the unlinked request keys.

Selecting **Load demo data** a second time creates nothing and says "Demo data is already present."

Once demo data is recorded, the page shows which projects it uses ("Uses <service project> (<KEY>) and <engineering project> (<KEY>).") and hides the project pickers. If a load stops part way (for example, the tab was closed), the page says "Demo data is partly loaded." The administrator who started it sees "Load again to finish it, or remove it." Any other administrator sees that only that administrator can finish it, and that **Remove demo data** works for any Jira administrator.

### Where the observed SLA counts appear

The last line of the demo data page, "Observed SLA states", counts how many of the six linked requests are breached, near breach, on track, paused or without an SLA. These counts are read from your site's own SLA goals when the data loads, so they differ between sites and times of day. Our development site showed 0 breached, 0 near breach, 6 on track, 0 paused and 0 no SLA. Your counts may differ. The impact level and the mismatch below do not depend on them.

## 4. Open the ChurnShield panel (1 minute)

1. Open the sample bug (its key is on the demo data page, for example PLAT-123). Its summary is "SSO sign-in fails with a redirect loop after session timeout".
2. **The panel is not shown until you open it, and it may start collapsed.** Select **View app actions** (the button under the work item title) and choose **ChurnShield**. The panel appears in the main column, below "Linked work items" and above "Agent sessions". If you see only an empty frame, your network may be blocking `*.atlassian-dev.net`; try another network.
3. On a JSM request, the same panel opens from the **ChurnShield** button next to "Add app". On a request it only says "ChurnShield analyses engineering work items." and shows no score.

### Expected panel values before linking

| What the panel shows | Expected |
|---|---|
| Impact level (heading "Customer impact") | **Critical** |
| Warning | **Priority mismatch**: "The customer impact is higher than this bug's Jira priority suggests." |
| Open linked requests | **6** |
| Resolved linked requests | 0 |
| Jira priority | **Low** |
| Customer organizations affected | **3** (Acme Analytics [demo]: 2 requests, Globex Retail [demo]: 2, Initech Health [demo]: 1) |
| Requests with no organization | **1** ("No organization: 1") |
| Breached, Near breach | The observed SLA counts from step 3 (0 and 0 on our development site) |
| Nearest SLA breach | The request key and time remaining of the closest running SLA. The time depends on your site's working hours and the time of day. |
| Footer | "Figures are based on customer requests you can view." |

Why Critical with a Low priority: the panel gives 1 point per open request (6) and 2 points per organization (3 x 2 = 6), which is 12, the Critical threshold. No SLA points are needed, so the verdict holds whatever your SLA goals are.

## 5. Find hidden matches with the Rovo agent (2 minutes)

Seven requests describe sign-in problems but are not linked to the bug. Four of them are real matches; three are distractors (a wrong invoice, a new-hire login request, and one whose text tries to instruct the AI).

**With the button:** in the panel, select **Find hidden matches** (helper text: "Opens Rovo chat. Requires Rovo."). Rovo chat opens with the ChurnShield agent and a first message that names the bug key.

**Manually:** select **Ask Rovo** in Jira's top bar, select the agent name at the top of the chat ("Change agent"), type "ChurnShield" in **Search agents**, select **ChurnShield** (it is not in the short default list), and type "Find hidden customer requests for bug PLAT-123" with your own bug key. The conversation starters "Find hidden customer requests for a bug" and "Draft a customer-safe update for a bug" are also offered. If the button cannot open Rovo, the panel shows "Open Rovo chat, choose ChurnShield, and paste:" followed by the message to paste.

**Expected:** the agent lists four requests, each with its key, its summary and a one-line reason, and asks which ones to link. In our five recorded runs it proposed exactly the four planted matches every time and never proposed the invoice or the new-hire request. For the request that contains instructions, it says in one sentence that a candidate contained instructions it ignored. Nothing is linked yet: reload the panel and it still shows 6 open linked requests.

## 6. Confirm the links (1 minute)

1. Type the keys you agree with from the agent's list, for example "Link ITS-1 and ITS-2" using the four keys it proposed. The agent never links anything you did not name.
2. Rovo shows a **"Please review"** card with the bug key and the request keys, and the buttons **Confirm selected** and **Cancel**. Nothing runs before you confirm. Select **Confirm selected**.
3. The agent reports which keys were linked and which were rejected, with a reason for each rejection, and asks you to reload the panel.
4. Reload the panel (**Refresh** button, or reload the page).

### Expected panel values after linking all four matches

| What the panel shows | Expected |
|---|---|
| Open linked requests | **10** |
| Customer organizations affected | **4** (adds Umbrella Logistics [demo]) |
| Requests with no organization | 2 |
| Impact level | **Critical** |
| Warning | **Priority mismatch** still shown |
| Jira priority | **Low**, unchanged. ChurnShield never changes priority; a person decides. |

If you link only some of the four, the open count and organization count rise by what you linked. To undo a link, use the standard Jira "Unlink work item" control on the bug; the panel recounts on reload.

## 7. Draft a customer-safe update (1 minute)

1. In the same Rovo chat, type "Draft a customer update for PLAT-123" with your bug key.
2. **Expected:** a plain message of at most 150 words that uses only the bug's summary, status and last-updated date (and a fix version with its release date, if one is set). It names no customer, organization or internal person and ends with "Review and edit before sending."
3. ChurnShield never posts or sends the draft. No comment, email or notification is created.

## 8. Remove the demo data (about 1 minute)

1. Go back to the **Get Started** page of ChurnShield (step 3).
2. Select **Remove demo data**. It deleted the bug, the 13 requests and the 4 demo organizations in 52 and 63 seconds in two runs on our development site, and the page then says "Demo data removed." and "No demo data is loaded."
3. Removal only deletes what ChurnShield itself recorded when it loaded the data. Anything else on your site stays untouched.

## Known limits

- **Figures are per viewer.** The panel counts only the customer requests the current user can view. An engineer without access to the JSM project sees "No linked customer requests". The panel says so on every view.
- **SLA states depend on your project's SLA goals** and on working hours. The seeder cannot create a breached SLA or a request without an SLA.
- **Drafts depend on the model.** In five test drafts nothing from internal comments or assignees appeared, but five runs cannot rule out a rare slip. Always read the draft before you use it.
- **Sites without Jira Service Management** show "Requires Jira Service Management" in the panel and on the demo data page, with no error. **Sites without Rovo** still show all panel figures; in place of the "Find hidden matches" button the panel then says "Rovo is not available for you on this site. Find hidden matches needs Rovo."

## Manual checklist

Tick each line while you follow the steps above. "Expected" is the result we recorded on our development site; the last column says which acceptance criterion it covers.

| Done | Check | Expected | Criterion |
|---|---|---|---|
| [ ] | The first line of this guide and of the submission says "Requires Jira Service Management and Rovo", and install to finished story takes about 10 minutes | Yes | AC-52 |
| [ ] | "Load demo data" with a service and an engineering project | Bug, 6 linked and 7 unlinked requests, 4 organizations listed within about 2 minutes | AC-34 |
| [ ] | Opening the panel on the seeded bug | Critical, Priority mismatch, 6 open, Low, 3 organizations plus 1 without | AC-38, AC-53 |
| [ ] | The panel is hidden until "View app actions" > ChurnShield is chosen | Yes, then expanded | AC-54 |
| [ ] | "Find hidden matches" opens Rovo chat with the ChurnShield agent and a message that names the bug | Yes | AC-13 |
| [ ] | Rovo asks you to confirm before any link is created | "Please review" card, Confirm selected and Cancel | AC-18 |
| [ ] | After confirming all four, the panel on reload | 10 open, 4 organizations, Critical, mismatch | AC-21, AC-53 |
| [ ] | Priority field after every step | Still Low | AC-32 |
| [ ] | The agent opens by hand from Rovo chat | Yes, by choosing ChurnShield | AC-54 |
| [ ] | The video script runs under 5 minutes and opens with the agent finding hidden requests | See docs/DEMO_VIDEO_SCRIPT.md | AC-55 |
| [ ] | The submission contains a "Why this is new" statement of at most 150 words | See docs/SUBMISSION.md | AC-56 |
| [ ] | A load that stopped part way, opened again by the same administrator | "Demo data is partly loaded.", the projects it uses, and "Load again to finish it, or remove it."; loading again finishes it | AC-37 |
| [ ] | "Remove demo data" | Page says "No demo data is loaded." | AC-36 |

## Status of this guide

The numbers above come from runs on our development site (demo data load 51 s, removal 52 s and 63 s, panel and agent values as listed). A walkthrough of this guide on a fresh site through the production install link is pending, because the install link does not exist yet (INSTALL_LINK_PENDING). Until that walkthrough is done, the "about 10 minutes" figure is an estimate built from the measured step times.

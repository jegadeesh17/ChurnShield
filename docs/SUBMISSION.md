# ChurnShield submission text

Text for the Codegeist 2026 submission form. Each section is pasted into one field.

## Testing instructions

Requires Jira Service Management and Rovo

Install link: INSTALL_LINK_PENDING

You need a Jira Cloud site where you are a site administrator, with a JSM service project and a Jira software project already created. Total time: about 10 minutes. All names in the demo data are fictitious.

1. Install the app from the link above and accept the "Allow access" prompt if Jira shows one.
2. Open Jira settings > Marketplace apps > Manage apps > **Take me there** (Connected apps), then ChurnShield > **...** menu > **Get Started**. This "ChurnShield demo data" page is not in the Apps sidebar. Pick your service project and your engineering project, then select **Load demo data**. It takes about 1 minute (51 seconds on our development site). The page then lists the bug, 6 linked requests, 7 unlinked requests, 4 organizations and the observed SLA states.
3. Open the sample bug (its key is on that page). The ChurnShield panel is hidden until you open it and may start collapsed: select **View app actions** under the title, then **ChurnShield**.
4. Check the panel against the expected values below.
5. In the panel select **Find hidden matches**. Rovo chat opens with the ChurnShield agent. If it does not, open Rovo chat manually, choose ChurnShield and type "Find hidden customer requests for bug" with your bug key. The agent proposes four requests with a one-line reason each and links nothing yet.
6. Type the four keys the agent proposed (for example "Link ITS-1, ITS-2, ITS-3 and ITS-4", using your keys). Rovo shows a "Please review" card; select **Confirm selected**. Reload the panel and compare it with the second set of expected values.
7. In the same chat, type "Draft a customer update for" and your bug key. The draft has at most 150 words, names no customer and ends with "Review and edit before sending." Nothing is posted.
8. Back on the Get started page, select **Remove demo data** (about 1 minute). It deletes only what the app created.

**Expected panel values after step 3:** impact level Critical, "Priority mismatch" warning, 6 open linked requests, Jira priority Low, 3 customer organizations plus 1 request with no organization.

**Expected panel values after step 6:** 10 open linked requests, 4 customer organizations plus 2 requests with no organization, impact level Critical, "Priority mismatch" still shown, Jira priority still Low.

The Breached and Near breach counts and the nearest SLA breach time come from your site's SLA goals and working hours. They are shown as "Observed SLA states" on the demo data page and can differ from our development site (0 breached, 0 near breach, 6 on track). The impact level and the mismatch do not depend on them.

**Known limits:**

- Figures are per viewer: the panel counts only the customer requests the current user can view (the panel says so).
- SLA states depend on the project's SLA goals; the demo data cannot force a breached SLA.
- Drafts come from a language model. In 5 test drafts nothing from internal comments or assignees appeared, but 5 runs cannot rule out a rare slip, so read every draft before you use it.
- Full instructions with a checklist: https://github.com/jegadeesh17/ChurnShield/blob/main/docs/TESTING.md

## Why this is new

Jira shows a bug's priority, and Jira Service Management shows each customer request and its SLA. JSM's Similar requests panel lists recent requests with similar titles, and Marketplace apps rank issues by CRM deal value or find duplicate tickets. None of the tools we checked weighs the open requests linked to an engineering bug, their SLA state and the customers behind them against that bug's priority.

ChurnShield adds two things. First, a customer- and SLA-weighted priority mismatch across JSM and Jira: open linked requests, their SLA state and the number of distinct customer organizations are scored by a fixed, deterministic formula, then compared with the bug's priority. Second, a Rovo agent finds open requests that describe the same problem in different words but are not linked, and links only the ones a person confirms. It never changes priority and never contacts customers.

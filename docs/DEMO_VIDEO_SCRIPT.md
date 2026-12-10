# ChurnShield demo video script

Target length: 3:17, under the 5:00 limit. The video opens with the agent finding hidden, unlinked customer requests, before any other feature (AC-55).

Timing rule: narration is timed at 140 words per minute (2.33 words per second), plus the listed pauses. Total narration 383 words = 164.1 s. Total pauses 33 s. Total 197.1 s = 3:17. That leaves 1:43 of slack under 5:00, and 1:28 under the 4:45 working limit.

## Before recording

1. Use a demo site with Jira, JSM and Rovo. Load the demo data on the app page (Manage apps > Take me there > Connected apps > ChurnShield > ... menu > Get Started). Use only the fictitious seeded names (Acme Analytics [demo], Globex Retail [demo], Initech Health [demo], Umbrella Logistics [demo]). Keep other projects, customer names and the site address out of frame.
2. Record the panel on the seeded bug first (6 open, 3 organizations plus 1 with none, Critical, Priority mismatch). You cut this clip into scene 3 as the "before" view.
3. Remove or hide any other apps and notifications. Use a clean browser window at 1920 x 1080.
4. Rehearse scenes 1 to 5 once so the agent's answers are known, then record. If the agent is slow, cut the wait; the pauses below already assume the cut.

## Scenes

| # | Time | Duration | On screen | Narration words | Pause |
|---|---|---|---|---|---|
| 1 | 0:00 | 47.4 s | Seeded bug (summary "SSO sign-in fails with a redirect loop after session timeout", priority Low). Select **Find hidden matches** in the panel. Rovo chat opens with the ChurnShield agent. The agent lists four requests with one-line reasons, then the note about the request that held instructions. | 92 | 8 s while the agent answers (cut) |
| 2 | 0:47 | 23.6 s | Type the four keys. The Rovo "Please review" card shows the keys. Select **Confirm selected**. The agent reports the links. | 41 | 6 s for the card and the result |
| 3 | 1:11 | 25.1 s | Cut to the saved "before" panel (6 open, 3 organizations, Critical, Priority mismatch, priority Low). Then reload the live panel: 10 open, 4 organizations, Critical. | 47 | 5 s for the reload |
| 4 | 1:36 | 15.9 s | Panel organization list, the nearest SLA breach line, the Jira priority still Low. | 30 | 3 s |
| 5 | 1:52 | 32.1 s | Rovo chat: ask for a customer update. The draft appears and ends with "Review and edit before sending." The bug has no new comment. | 61 | 6 s while the draft appears |
| 6 | 2:24 | 20.0 s | Connected apps > ChurnShield > Get Started. Time-lapse of **Load demo data** and **Remove demo data** (the real load takes about 1 minute; the clip is sped up and says so). | 42 | 2 s |
| 7 | 2:44 | 15.4 s | The bug with its panel, full screen. | 36 | 0 s |
| 8 | 2:59 | 17.6 s | Title card: "ChurnShield. Runs on Atlassian. No external AI." | 34 | 3 s on the end card |

## Narration

Read each scene at an even pace. Every scene's word count is in the table above.

### Scene 1: the agent finds the hidden requests

> This is a Jira bug. Its priority is Low, so engineering will not hurry. But customers are writing in about it, in their own words, and nobody has linked those reports to the bug. I select Find hidden matches. Rovo chat opens with the ChurnShield agent. It searches the open service requests that are not linked, and finds four that describe the same sign-in loop, each with a one-line reason. It leaves out an unrelated invoice question. And it tells me one request contained instructions aimed at the AI, which it ignored.

### Scene 2: only confirmed links

> The agent proposes. It does not act. I name the four request keys. Rovo asks me to review and confirm before anything runs, and I confirm. The agent reports four linked and none rejected, and asks me to reload the panel.

### Scene 3: the panel before and after

> Now the panel. Before linking: six open requests, three customer organizations, impact Critical, against a Low priority. ChurnShield flags a priority mismatch. After linking: ten open requests, four organizations, still Critical. The score is plain deterministic code, not AI. The same evidence always gives the same verdict.

### Scene 4: the engineer view

> An engineering lead sees what matters: which organizations are affected, how many requests each, and the request closest to breaching its SLA. ChurnShield never changes the priority. The engineer decides.

### Scene 5: a customer-safe draft

> Back in chat, I ask for a customer update. The agent reads only six fields from the bug: summary, status, status category, resolution, fix versions and last update. No comments, no names. It writes under one hundred and fifty words and ends with: Review and edit before sending. ChurnShield never posts it. I copy it, edit it, and send it myself.

### Scene 6: demo data in 20 seconds

> To try this yourself, open Connected apps, ChurnShield, Get Started. Load demo data creates a bug, thirteen requests and four demo organizations. Remove demo data deletes only what the app created. Loading takes about a minute, so this clip is sped up.

### Scene 7: why it matters

> Twelve customers can report one login bug in twelve different ways. Support sees twelve tickets. Engineering sees one bug marked Low. ChurnShield connects them, shows the real impact, and helps support tell customers what is happening.

### Scene 8: Runs on Atlassian, no external AI

> ChurnShield runs entirely on Atlassian. It makes no external network calls and uses no outside AI service. Every read runs as the signed-in user, so Jira's own permissions apply. All AI runs inside Rovo.

## Timing check

Read the narration aloud with a timer: the spoken text alone should take about 2:44 (164 s) at a steady pace. With the pauses the video should land between 3:10 and 3:25. If it passes 4:45, shorten scene 5 first.

Status: the timing above is computed from word counts. It has not been confirmed with a read-aloud or a recorded take.

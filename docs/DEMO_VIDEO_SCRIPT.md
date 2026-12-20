# ChurnShield demo video script

Target length: 3:21, under the 5:00 limit. The video opens on the sample bug's empty panel (priority Low, nothing linked), then shows the agent finding hidden, unlinked customer requests, before any other feature (AC-55).

The published video (https://youtu.be/bRKzNqK5R6s, 2:38) tells the same story in a shorter form: about 40 seconds of slides (the hook, the problem and the idea), then the live demo in the order of scenes 1 to 4, starting on the sample bug's empty panel, then slides on trust and on trying the demo data, and the end card. The narration was rewritten for that structure; the scene table below is the original recording plan.

Timing rule: narration is timed at 140 words per minute (2.33 words per second), plus the listed pauses. Total narration 396 words = 169.7 s. Total pauses 31 s. Total 200.7 s = 3:21. That leaves 1:39 of slack under 5:00, and 1:24 under the 4:45 working limit.

## Before recording

1. Use a demo site with Jira, JSM and Rovo. Load the demo data on the app page (Manage apps > Take me there > Connected apps > ChurnShield > ... menu > Get Started, or the direct link in the testing guide). Use only the fictitious seeded names (Acme Analytics [demo], Globex Retail [demo], Initech Health [demo], Umbrella Logistics [demo]). Keep other projects, customer names and the site address out of frame.
2. Open the sample bug's panel before linking anything: it must show "No linked customer requests" and Jira priority Low. This is the opening shot of scene 1. Do not link anything before recording scene 1.
3. Remove or hide any other apps and notifications. Use a clean browser window at 1920 x 1080.
4. Rehearse scenes 1 to 4 once on a second set of demo data so the agent's answers are known, remove that data, load fresh data, then record. If the agent is slow, cut the wait; the pauses below already assume the cut.

## Scenes

| # | Time | Duration | On screen | Narration words | Pause |
|---|---|---|---|---|---|
| 1 | 0:00 | 55.1 s | Sample bug (summary "SSO sign-in fails with a redirect loop after session timeout", priority Low). The panel is empty: "No linked customer requests". Select **Find hidden matches**. Rovo chat opens with the ChurnShield agent. The agent lists five requests with one-line reasons, then the note about the request that held instructions. | 110 | 8 s while the agent answers (cut) |
| 2 | 0:55 | 23.6 s | Type the five keys. The Rovo "Please review" card shows the keys. Select **Confirm selected**. The agent reports the links. | 41 | 6 s for the card and the result |
| 3 | 1:19 | 39.4 s | Reload the panel: 5 open requests, 4 organizations plus 1 with no organization, Critical, "Priority mismatch", the "Why Critical" line, Jira priority still Low. Cut back to the empty panel from scene 1 for a one-second comparison. | 78 | 6 s for the reload |
| 4 | 1:58 | 32.1 s | Rovo chat: ask for a customer update. The draft appears and ends with "Review and edit before sending." The bug has no new comment. | 61 | 6 s while the draft appears |
| 5 | 2:30 | 28.1 s | Connected apps > ChurnShield > Get Started. Time-lapse of **Load demo data** and **Remove demo data** (the real load takes 1–2 minutes and the removal about 1 minute; the clip is sped up and says so). | 61 | 2 s |
| 6 | 2:58 | 22.3 s | The bug with its panel, then the title card: "ChurnShield. Runs on Atlassian. No external AI." | 45 | 3 s on the end card |

## Narration

Read each scene at an even pace. Every scene's word count is in the table above.

### Scene 1: the empty panel, then the agent finds the hidden requests

> This is a Jira bug. Its priority is Low, and the ChurnShield panel says no customer requests are linked. As far as Jira knows, nobody is affected, so engineering will not hurry. But customers are writing in about it, in their own words, and nobody has linked those reports to the bug. I select Find hidden matches. Rovo chat opens with the ChurnShield agent. It searches the open service requests that are not linked and proposes five that describe the same sign-in loop, each with a one-line reason. It leaves out an unrelated invoice question. And it tells me one request contained instructions aimed at the AI, which it ignored.

### Scene 2: only confirmed links

> The agent proposes. It does not act. I name the five request keys. Rovo asks me to review and confirm before anything runs, and I confirm. The agent reports five linked and none rejected, and asks me to reload the panel.

### Scene 3: the panel after linking

> Now I reload the panel. Five open requests, four customer organizations plus one request with no organization. Impact: Critical, against a Jira priority of Low, so ChurnShield flags a priority mismatch. And it shows its working: five open requests times one, plus four organizations times two, equals thirteen, and Critical starts at twelve. The score is plain deterministic code, not AI, so the same evidence always gives the same verdict. ChurnShield never changes the priority. The engineer decides.

### Scene 4: a customer-safe draft

> Back in chat, I ask for a customer update. The agent reads only six fields from the bug: summary, status, status category, resolution, fix versions and last update. No comments, no names. It writes under one hundred and fifty words and ends with: Review and edit before sending. ChurnShield never posts it. I copy it, edit it, and send it myself.

### Scene 5: demo data in under 30 seconds

> To try this yourself, open Connected apps, ChurnShield, Get Started, or use the direct link from the testing guide. Load demo data creates one Low priority bug, five matching requests, three unrelated ones and four demo organizations, and links nothing. Loading takes one to two minutes, so this clip is sped up. Remove demo data deletes only what the app created.

### Scene 6: why it matters, and the end card

> Many customers can report one login bug in many different ways. Support sees many tickets. Engineering sees one bug marked Low. ChurnShield connects them, shows the real impact, and helps support tell customers what is happening. It runs entirely on Atlassian, with no external AI.

## Timing check

Read the narration aloud with a timer: the spoken text alone should take about 2:50 (170 s) at a steady pace. With the pauses the video should land between 3:15 and 3:30. If it passes 4:45, shorten scene 4 first.

Status: the timing above is computed from word counts. It has not been confirmed with a read-aloud or a recorded take.

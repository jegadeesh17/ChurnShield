# ChurnShield

Requires Jira Service Management and Rovo.

ChurnShield is an Atlassian Forge app for Jira and Jira Service Management (JSM) with a Rovo agent. It stops a low-priority engineering bug from hiding many affected customers: the Jira issue panel shows how many open customer requests are linked to a bug, how close their SLAs are to breach and how many customer organizations are affected, and it flags a priority mismatch when that impact contradicts the bug's Jira priority. The Rovo agent finds open requests that describe the same problem but are not linked, links only the ones you confirm, and drafts a customer-safe status update that you edit and send yourself.

Built for Atlassian Codegeist 2026, category Apps for Business Teams, with the Best Agents (Rovo) bonus in view.

Demo video (2:38): [https://youtu.be/bRKzNqK5R6s](https://youtu.be/bRKzNqK5R6s)

## The demo story

The demo data page loads one sample bug with priority Low and eight customer requests, none linked to it. Opened as it is, the bug's panel says "No linked customer requests": Jira says Low and nothing shows that anyone is affected. In Rovo chat, the agent finds the five requests that describe the same sign-in problem. You confirm the links, reload the panel, and it shows 5 open requests, 4 customer organizations and 1 request with no organization, impact level **Critical**, a **Priority mismatch** warning, and the working behind the verdict: "Why Critical: 5 open requests × 1 + 4 organizations × 2 = 13 (Critical is 12 or more)." The Jira priority stays Low; a person decides what to do.

## Features

- **Customer impact panel** on every Jira work item: open linked requests, breached and near-breach SLAs, distinct customer organizations, the nearest SLA breach, and a **Priority mismatch** warning. The score is a pure function with fixed rules, with no AI and no randomness, so the same evidence always gives the same verdict, and a "Why <level>" line under the level lists the terms that add up to the score. Requests whose SLA you cannot see are counted and labelled "SLA not visible to you".
- **Find hidden matches**: the Rovo agent searches open service requests that are not linked to the bug and explains each match in one line. It usually proposes the five demo requests and may also list similar requests that already exist on your site.
- **Confirmed linking**: nothing is linked until you name the request keys and confirm in Rovo's review card. Links are ordinary Jira links, made as you.
- **Customer-safe draft**: the agent drafts an update from six whitelisted bug fields only (summary, status, status category, resolution, fix versions, last update). ChurnShield never posts or sends it, and never changes the bug's priority.
- **Demo data page**: loads and removes a sample bug (priority Low), 5 matching customer requests, 3 unrelated requests and 4 demo organizations in one click (1–2 minutes to load, about 1 minute to remove). It links nothing, so you link the matches yourself and the whole story can be tried in about 10 minutes.
- **Runs on Atlassian**: no external network calls, no outside AI service, no Forge LLMs. Every Atlassian call runs as the signed-in user, so Jira's permissions apply.

## Install

Install link: [Install ChurnShield](https://developer.atlassian.com/console/install/96100143-14bf-4b07-80fd-f5fe4ddc2d92?signature=AYABeA17oyeMmIGSs9cWvNafqGsAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucByZzfVs0pxRzHMLiaLnUG5QAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDENHCd%2By1OIfliWjfgIBEIA7sX7EZrGOl%2BturzbMxykl2Ku%2Fz8GNo8%2BUXCKoNkzAXAC%2BhjmYEtBaxUa6FchM7cAHUjaPptATk5AAafgAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFg23A8a%2F6KR1zu9nd2SThLAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMLBArhP60KC%2BIcEo9AgEQgDtS0QtHWpp23ZT5jcin03zf72C8O6n2YJt1SHtt%2BzGMiATEqpLqfCTsv1v8ZCfuCmoQraQR0rpCU2XbngAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAXRV4p6gecmj6ngkHjDZz6sAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAzvrQZopfGd%2BDuxAAACARCAOxfGFxybrQI2zog4FtxZMGqD9rU%2BKTZxOVZnxj8KzYhxYc6qde8VtNcsij9AG0zv2%2Fsuf1LNI0l%2FubgcAgAAAAAMAAAQAAAAAAAAAAAAAAAAAKyDRauouNFmuB5ufDb0bhH%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKT90YTIoDwjITMUk540tqwUuTzYdcAFYfY2U6H4xtHJbhHlnlWA321QOhUSXJ9MA2eBBeOs4I2Hv1RGdg4lpR6A9o%3D&product=jira)

Demo data page direct link: `https://YOUR-SITE.atlassian.net/jira/settings/apps/get-started/96100143-14bf-4b07-80fd-f5fe4ddc2d92/ff911ce7-716f-4b09-a14f-8db480075a4b` (replace YOUR-SITE with your site name; also reachable through Jira settings > Marketplace apps > Manage apps > Connected apps > ChurnShield > ... > Get Started)

You need a Jira Cloud site with Jira Service Management and Rovo, where you are a site administrator and your account has access to Jira Service Management. The testing guide's step 0 explains how to add it on the Free plan. Step-by-step instructions with the values to expect are in [docs/TESTING.md](docs/TESTING.md).

## Run the tests

Fast check (lint, type check, every test except the slow ones):

```
npm run lint && npm run typecheck && npm run test:fast
```

Full check (also the slow tests and Forge manifest validation, which needs the Forge CLI):

```
npm run lint && npm run typecheck && npm test && forge lint
```

No test calls a real Atlassian site or needs credentials.

## Documentation

- [docs/TESTING.md](docs/TESTING.md): how to install and test the app in about 10 minutes
- [docs/SPEC.md](docs/SPEC.md): what the app does, with numbered acceptance criteria
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how it is built
- [docs/DECISIONS.md](docs/DECISIONS.md): the design decisions and their reasons
- [CHANGELOG.md](CHANGELOG.md): notable changes

## How this was built

ChurnShield was built with an AI coding assistant (Kiro) working under the direction of the project owner, who set the product goals and approved the design. The specification, architecture and task plan were produced beforehand with [SEA (Software Engineering Agents)](https://github.com/jegadeesh17/SoftwareEngineeringAgents). The assistant helped turn them into a specification, an architecture and decision records, then wrote the code and tests against them. Every acceptance criterion that code can check has an automated test. Behaviour that only exists inside Jira, Rovo or JSM (the panel, Rovo's confirmation card, SLA data, demo data load and removal) was checked by hand on a real development site, and the results are recorded in the "Spike results" table in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The AI in the running app is Rovo only.

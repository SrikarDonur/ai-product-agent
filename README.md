# Casework: an autonomous product and engineering agent

People describe a problem in plain language ("the collection dashboard is showing incorrect numbers", "we need AI to improve agent productivity"). Casework owns the case:
- it investigates a sample application with tools and classifies the request
- it either fixes a bug in an isolated copy, runs the tests and opens a pull request for review, or escalates with full evidence
- for product requests it runs discovery, records each stakeholder's requirements, detects conflicts and drafts a versioned PRD
- humans approve, resolve conflicts and confirm the outcome

The model decides; **the code decides what is allowed**. Every safety rule is enforced in code, not in the prompt, and every action is recorded in an append-only audit trail.

> Prototype on fictional data. The investigation target is a sandbox app in `sandbox/app`. No production system is connected. The demo login is not authentication. See `docs/LIMITATIONS.md`.

## Quick start (Windows, PowerShell)

Requirements: Node.js 22.13+ or 23.4+ (built-in `node:sqlite`; tested on 22 and 26). There are no packages to install. **Full step-by-step setup and troubleshooting: `docs/SETUP.md`.**

```powershell
cd "<project folder>"
npm test                                  # offline software tests, no API key needed
$env:GEMINI_API_KEY = "<your key>"         # set in the terminal; never commit or paste it
npm start                                 # http://127.0.0.1:3000
```

Optional settings (set them in the same terminal before `npm start`):

| Variable | Meaning |
|---|---|
| `GEMINI_MODEL` | Gemini model (default `gemini-3.1-flash-lite`) |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | Use OpenAI instead (default `gpt-4o-mini`) |
| `MODEL_MIN_INTERVAL_MS` | Pace calls for free-tier quotas, for example `4500` |
| `PRICE_IN_PER_M`, `PRICE_OUT_PER_M` | USD per million tokens, for cost estimates in eval |
| `PORT`, `DATABASE_PATH` | Server port and SQLite file (default `cases.sqlite`) |

Without a key, the UI works but the agent refuses with a clear message. There is no fake answer.

## Running without the author's API key

**No API key is included in this repository, by design.** Keys are personal, and committing one would leak it.

- **To run the live agent,** use your own key. A free Google Gemini key takes about 2 minutes (see `docs/SETUP.md` §5); an OpenAI key also works. Set it as an environment variable in your terminal; no code or config changes are needed.
- **Without any key,** you can still check most of the system:
  - `npm test` runs 43 offline tests of every safety rule: tool jail, read-only SQL, workspace-only patches, PR gate, conflict detection, approval gates, RBAC, append-only audit, retries and repair.
  - `npm start` opens the UI, with the demo users and the `/sandbox` page that shows the seeded bug.
  - Recorded **real-model** runs:
    - `eval/results/`: baseline v1, v2 and v3 summaries, plus `run-*.json` files with full transcripts, every tool call and every grader check
    - `docs/live-runs/`: smoke-test transcripts, including failures
- The demo video shows the full flow running live.

## Commands

| Command | What it does |
|---|---|
| `npm test` | 43 offline tests of the rules: tool jail, read-only SQL, workspace patches, PR gate, conflicts, approvals, RBAC, audit, retries. Model responses are scripted here. |
| `npm run test:sandbox` | The sandbox app's own tests. **Expected to fail**: they expose the seeded bug. |
| `npm run smoke` | One live conversation against the real model, printing every tool call, the decision, tokens and time. Pass turns as arguments; prefix with a user id to speak as someone else, for example `"vikram: It must be Excel"`. |
| `npm run eval` | The live evaluation: 17 cases, deterministic graders, fault injection. Writes `eval/results/`. Use `node eval/run.js --list` or `--only <ids>`. |

## Using the app

- **Acting as (demo login)** in the top bar picks a user:

  | User | Role |
  |---|---|
  | riya, vikram | requester |
  | arjun | PM |
  | meera | engineer |
  | kabir | compliance |
  | admin | admin |

- **The case panel shows:**
  - the conversation, with who said what
  - the classification, its history and confidence
  - model calls, tokens and time
  - a **Product** panel (requirements, conflicts, PRD versions, approvals, tickets) with buttons only for roles the server accepts
  - the **activity log**, with every tool call and result
- **Collection sandbox** in the sidebar shows the sample app's dashboard and finance totals for a date.
- A PR or escalation from the agent is written to `workspaces/case-<id>/` as `PR.md` and `changes.diff`, or `ESCALATION.md`.

## Project layout

```text
server.js        HTTP API, demo identity, per-action permission checks, human-only endpoints
auth.js          demo users, roles, can(user, action)
agent.js         system prompt, bounded tool loop, output validation and repair, status reconciliation
tools.js         every tool and its safety rules (jail, read-only DB, workspace patches, gates)
store.js         SQLite: cases, append-only events and decisions, model calls, requirements, conflicts, PRDs, approvals, tickets
sandbox/app/     the FICTIONAL app under investigation (code, tests, config, data, logs, business rules)
sandbox/db.js    read-only SQLite view of the sandbox data
eval/            evaluation cases, graders, runner, results
scripts/         live smoke test
public/          vanilla JS UI
docs/            DECISIONS (decision log), ARCHITECTURE, LIMITATIONS, DEMO script, live-runs/
```

Setup: `docs/SETUP.md`. Read in this order: `docs/ARCHITECTURE.md`, `tools.js`, `agent.js`, `store.js`, `server.js`, then `EVALUATION.md`.

## Status

**Implemented:**
- all 5 mandatory scenarios, end to end on a real model
- code-enforced tools and the safety rules around them
- versioned requirements, conflicts, PRDs, approvals and tickets
- demo role-based access
- an append-only audit trail
- latency and token tracking
- failure handling: retry, repair, step budget, escalation
- a live evaluation harness with measured results (baseline 12/17, then v2 9/10 on the re-run set)

**Not implemented:** see `docs/LIMITATIONS.md`, which covers real integrations (GitHub, Jira, Slack), scheduled follow-ups, learning from feedback, real authentication and container isolation.

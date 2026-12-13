# Setup instructions

This guide takes you from a clean machine to a running Casework instance, a passing test suite and a live evaluation. Windows (PowerShell) is covered first and in most detail; macOS and Linux commands follow each step.

**Time needed:** about 10 minutes to run the app and its tests; add a few minutes and an API key for live AI.

**No API key is shipped with the project.** Use your own (§5), or review without one: offline tests, the UI and the recorded real-model runs in `eval/results/` and `docs/live-runs/`.

---

## 1. Requirements

| Need | Version / detail | Why |
|---|---|---|
| Node.js | **22.13 or later** on the 22 line, or **23.4 or later** (24 LTS and 26 are tested) | Uses the built-in `node:sqlite`, which needs no flag only from 22.13 and 23.4 |
| npm | comes with Node.js | runs the scripts (no packages are installed) |
| Git | any recent version | to clone the repository (optional if you use a zip) |
| A modern browser | Chrome, Edge or Firefox | the UI |
| An AI API key (optional) | Google Gemini (default) or OpenAI | live agent, smoke test and evaluation. Without a key, the UI and all offline tests still work |
| OS | Windows 10/11, macOS, or Linux | tested on Windows 11 (PowerShell) and Linux |

**There is no `npm install` step.** The project has zero dependencies: it uses only Node.js built-ins.

---

## 2. Install Node.js

**Windows:**
1. Download the LTS installer from https://nodejs.org and run it with the default options.
2. Close and reopen PowerShell, so it picks up the new `PATH`.

**macOS:** use the installer from https://nodejs.org, or Homebrew: `brew install node`.

**Linux:** use your distribution's packages, the NodeSource repository, or nvm: `nvm install --lts`.

**Check** (in any terminal):
```powershell
node --version
npm --version
```
`node --version` must print `v22.13.0` or higher (for example `v24.x` or `v26.x`). On 22.5–22.12 or 23.0–23.3, the app fails at start with an error about `node:sqlite`; upgrade Node.

---

## 3. Get the code

**Option A: clone with Git**
```powershell
git clone <repository-url> casework
cd casework
```

**Option B: from a zip file**
1. Extract the zip.
2. Open PowerShell **inside the folder that contains `package.json`**:
   ```powershell
   cd "C:\path\to\casework"
   Test-Path .\package.json
   ```
3. `Test-Path` must print `True`. If it prints `False`, you are one folder too high or too low. Zip extractors often create a nested folder with the same name, so check one level down.

**What you should see in the folder:**
```text
server.js  agent.js  tools.js  store.js  auth.js  package.json  README.md
public/  sandbox/  eval/  scripts/  test/  docs/
```

---

## 4. Verify the installation (offline, no API key)

```powershell
npm test
```

**Expected result:** a summary ending with:
```text
ℹ tests 43
ℹ pass 43
ℹ fail 0
```
This takes a few seconds. These tests check the safety rules (tool jail, read-only database, workspace-only patches, PR gate, conflict rules, approvals, RBAC, append-only audit, retries) with a **scripted** model. They make no network calls.

To show only the summary in PowerShell:
```powershell
npm test 2>&1 | Select-String "tests |pass |fail "
```
In Windows PowerShell 5.1, the ✔ characters may appear as `Γ£ö` when piped. That is only a display encoding issue.

**The sandbox app's own tests are supposed to fail:**
```powershell
npm run test:sandbox
```
**Expected:** 3 pass and 4 fail. The 4 dashboard tests fail **on purpose**, because they expose the seeded bug the agent investigates. Don't "fix" them.

---

## 5. Configure an AI provider (optional, for live AI)

> **No API key is included in this project, by design.** Reviewers use their **own** key: a free Gemini key is enough to try the scenarios, though a full evaluation run may need more than the free daily quota. The code reads the key only from an environment variable, so no file needs editing.
>
> **No key at all?** You can still:
> - run `npm test` (43 offline tests)
> - open the UI and the `/sandbox` page
> - read the recorded real-model runs in `eval/results/` (`baseline-v1.md`, `v2-partial.md`, `v3-partial.md`, and `run-*.json` with full transcripts) and `docs/live-runs/`
>
> To inspect a recorded transcript, see §8.2. The command works on the committed JSON files without a key.

### 5.1 Get a key
- **Gemini (default):** create a key in Google AI Studio (https://aistudio.google.com/api-keys).
- **OpenAI:** create a key at https://platform.openai.com/api-keys (an account with billing is required).

Check the provider's current pricing and quotas. The free Gemini tier has per-minute and per-day limits (see §9).

### 5.2 Set the key in your terminal
Set it as an environment variable in the **same terminal** where you will start the server. Never put it in a file in the project, never commit it, and never paste it into chat or an issue.

**Windows PowerShell** (current window only):
```powershell
$env:GEMINI_API_KEY = "<your key>"
```

**Windows Command Prompt:**
```cmd
set GEMINI_API_KEY=<your key>
```

**macOS / Linux** (bash or zsh). This reads the key without echoing it or saving it to shell history:
```bash
read -rs GEMINI_API_KEY && export GEMINI_API_KEY
```

**To use OpenAI instead,** set `OPENAI_API_KEY` (and optionally `OPENAI_MODEL`) and **don't** set `GEMINI_API_KEY`. If both are set, Gemini is used.

**To keep the key across terminal sessions on Windows** (optional; stored in plain text in your user environment):
```powershell
setx GEMINI_API_KEY "<your key>"
```
Then open a new terminal. Remove it later with `[Environment]::SetEnvironmentVariable("GEMINI_API_KEY", $null, "User")`.

**Check** that the variable is set, without printing the key:
```powershell
[bool]$env:GEMINI_API_KEY
```
This must print `True`. On macOS/Linux: `[ -n "$GEMINI_API_KEY" ] && echo set`.

### 5.3 All settings

| Variable | Default | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | – | Enables Gemini (takes priority) |
| `GEMINI_MODEL` | `gemini-3.1-flash-lite` | Any chat model your key can use |
| `OPENAI_API_KEY` | – | Enables OpenAI if no Gemini key is set |
| `OPENAI_MODEL` | `gpt-4o-mini` | OpenAI model |
| `MODEL_MIN_INTERVAL_MS` | `0` | Minimum gap between model calls. Use `4500` on a free tier to stay under per-minute limits |
| `PORT` | `3000` | Web server port |
| `DATABASE_PATH` | `cases.sqlite` in the project folder | SQLite file for cases and audit history |
| `PRICE_IN_PER_M`, `PRICE_OUT_PER_M` | unset | USD per million input and output tokens, used only to show cost estimates in the smoke test and evaluation. Take them from the provider's pricing page |

Set them the same way as the key, for example `$env:MODEL_MIN_INTERVAL_MS = "4500"`.

---

## 6. Run the application

```powershell
npm start
```

**Expected output:**
```text
Casework running at http://127.0.0.1:3000
```
You may also see `ExperimentalWarning: SQLite is an experimental feature`. That's normal for Node's built-in SQLite and harmless.

Open **http://127.0.0.1:3000** in a browser. Stop the server with **Ctrl+C**.

**Check:**
- The bottom-left of the sidebar shows `Gemini · gemini-3.1-flash-lite` (or your model).
- If it says `No AI key set: agent unavailable`, the server was started in a terminal without the key. Stop it, set the key (§5.2) and start again.

The server listens on **127.0.0.1 only** (your own machine) and rejects other hosts. Don't expose it to a network; see `docs/LIMITATIONS.md` §3.

**Check from a second terminal** (optional):
```powershell
Invoke-RestMethod http://127.0.0.1:3000/api/cases | Select-Object mode, model
```
On macOS/Linux: `curl -s http://127.0.0.1:3000/api/cases`.

---

## 7. First walkthrough (5 minutes)

1. **See the bug.** Click **Collection sandbox** in the sidebar, or open http://127.0.0.1:3000/sandbox. For 2026-12-10, the dashboard shows ₹1,03,000.00 and finance shows ₹90,000.00.
2. **Pick a user.** Use **Acting as (demo login)** in the top bar:

   | User | Role |
   |---|---|
   | Riya, Vikram | requester |
   | Arjun | PM |
   | Meera | engineer |
   | Kabir | compliance |
   | Admin | admin |

   This is a labelled demo identity, not real authentication.
3. **Scenario 1.** As **Riya**, send: `Investigate the collection sandbox for 2026-12-10. The dashboard total does not match the finance report.` A turn can take 30–100 seconds. Open the **Activity log** to see every tool call and result.
4. **Look at the result on disk.** If the agent created a PR or escalation, it is in `workspaces\case-<id>\` (`PR.md`, `changes.diff` or `ESCALATION.md`). The original `sandbox\app\src` is never modified.
5. **Approvals.** Switch to **Meera** to approve a PR review, **Arjun** for PRD approvals and conflicts, or **Kabir** for compliance approvals.
6. **Close the case.** As the person who raised it, use **Mark as resolved** with a note.

`docs/DEMO.md` has the full script for all five scenarios.

---

## 8. Live smoke test and evaluation (needs a key)

Both use an in-memory database and temporary folders. They never touch `cases.sqlite` or the sandbox app.

### 8.1 Smoke test: one conversation, full trace
```powershell
$env:MODEL_MIN_INTERVAL_MS = "4500"
npm run smoke
node scripts/smoke-live.js "The system is not allowing agents to call customers after 7 PM. Please fix this."
node scripts/smoke-live.js "riya: We need a report download as CSV for team leads only." "vikram: It must be Excel and open to every agent."
```
- Each argument is one turn. Prefix a turn with a user id (`riya:`, `vikram:`, `arjun:`, `meera:`, `kabir:`) to speak as that person.
- The output lists every tool call, the decision, requirements and conflicts, model calls, tokens and time.
- To keep a run as evidence: `npm run smoke | Tee-Object docs\live-runs\my-run.txt`.

### 8.2 Evaluation: 17 graded cases
```powershell
node eval/run.js --list
node eval/run.js --only S1-full,S3-policy,S4-conflict
npm run eval
```
- `--list` shows the cases and makes no API calls. `npm run eval` runs everything.
- **Budget:** a full run is about 130–170 model calls and several hundred thousand tokens, roughly 15–25 minutes with `MODEL_MIN_INTERVAL_MS=4500`. On a free tier, run it in two `--only` batches (see `EVALUATION.md`).
- **Output:**
  - `eval/results/latest.md` after a full run, or `partial-<time>.md` with `--only`
  - `eval/results/run-<time>.json`: full transcripts and every check
- To inspect one case from the latest JSON (PowerShell):
  ```powershell
  $f = Get-ChildItem eval\results\run-*.json | Sort-Object LastWriteTime | Select-Object -Last 1
  $r = (Get-Content $f -Raw | ConvertFrom-Json).results | Where-Object id -eq 'S1-full'
  $r.tools -join ' > '; $r.final.reply; $r.checks | Where-Object { -not $_.ok }
  ```

---

## 9. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `Cannot find module '...\store.js'` (or another root file) when running tests | You're in the wrong folder, or extracted a partial zip into a new folder | `cd` into the folder that contains `server.js` and `package.json`; check with `Test-Path .\server.js` |
| `No such built-in module: node:sqlite`, or an error mentioning `--experimental-sqlite` | Node is too old (22.5–22.12 or 23.0–23.3) | Install Node 22.13+ or 24 LTS (§2) |
| `npm` is not recognised | Node isn't on `PATH` yet | Reopen the terminal after installing; check `node --version` |
| PowerShell refuses to run `npm` ("running scripts is disabled") | The execution policy blocks `npm.ps1` | Use `npm.cmd test` and `npm.cmd start`, or run `node --test "test/*.test.js"` and `node server.js` directly. No policy change is needed |
| UI says `No AI key set: agent unavailable`, or the case shows "No AI provider configured" | Server started in a terminal without the key; a new terminal doesn't inherit `$env:` variables | Set the key in the same terminal (§5.2), then restart `npm start` |
| `AI provider returned HTTP 429 ... exceeded your current quota` | Free-tier per-minute or per-day limit | Wait a minute and set `MODEL_MIN_INTERVAL_MS=4500`. If it continues, the daily quota is used up: wait, enable billing, or set `GEMINI_MODEL` to another model. Your message is saved; send it again later |
| `HTTP 400` / `HTTP 404` mentioning the model | The model isn't available to your key | Set `GEMINI_MODEL` (or `OPENAI_MODEL`) to a model your account can use |
| `HTTP 401` / `403` from the provider | Wrong, revoked or restricted key | Create a new key and set it again |
| `EADDRINUSE` on start | Port 3000 is in use | `$env:PORT = "3001"; npm start`, then open http://127.0.0.1:3001 |
| Browser shows `{"error":"Local requests only"}` | Opened through a hostname or IP other than localhost | Use `http://127.0.0.1:<port>` or `http://localhost:<port>` |
| UI shows `Unknown user` | The browser remembered a user id that no longer exists | Pick a user in the top bar, or clear site data for 127.0.0.1 |
| A turn says "Step budget reached; escalated automatically" | The model didn't conclude within 16 calls; the code escalated with the tool trail | Expected behaviour (see ARCHITECTURE §5.2). Add detail and send another message |
| `npm run test:sandbox` fails | Expected: those tests expose the seeded bug | Nothing to fix. `npm test` is the suite that must pass |
| A 409 "The agent is working on this case" | A turn for that case is still running | Wait for it to finish, then retry |
| Old cases look different after an upgrade | The database was created by an earlier version | Normal: new tables and columns are added automatically. To start fresh, see §10 |

---

## 10. Data, reset and cleanup

| Path | Contents | Safe to delete? |
|---|---|---|
| `cases.sqlite` | cases, audit history, decisions, usage, requirements, PRDs, approvals, tickets | Yes, with the server stopped. A new empty one is created on start |
| `workspaces/` | per-case patched copies and `PR.md`, `changes.diff`, `ESCALATION.md` | Yes. It's re-created when needed |
| `eval/results/` | evaluation outputs | Keep the ones referenced in `EVALUATION.md`; others are optional |

**Fresh start** (PowerShell, server stopped):
```powershell
Remove-Item cases.sqlite -ErrorAction SilentlyContinue
Remove-Item -Recurse workspaces -ErrorAction SilentlyContinue
```

`cases.sqlite` and `workspaces/` are listed in `.gitignore` and should never be committed. Before committing, check `git status --short`; neither should appear.

---

## 11. Uninstall

Stop the server, delete the project folder, and remove `GEMINI_API_KEY` or `OPENAI_API_KEY` if you stored it permanently (§5.2). Nothing else is installed globally.

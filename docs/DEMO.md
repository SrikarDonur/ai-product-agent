# Demo script and interview prep

## Before recording (5 minutes)
1. Start from a fresh database so case numbers are clean:
   ```powershell
   Remove-Item cases.sqlite -ErrorAction SilentlyContinue
   Remove-Item -Recurse workspaces -ErrorAction SilentlyContinue
   ```
2. Set up the terminal and start the server:
   ```powershell
   $env:GEMINI_API_KEY = "<key>"
   $env:MODEL_MIN_INTERVAL_MS = "4500"
   npm start
   ```
3. Open http://127.0.0.1:3000 and http://127.0.0.1:3000/sandbox.
4. The model is live and non-deterministic. If a take goes differently, that's fine: narrate what the activity log shows. That is the point of the design.

## Video outline (about 8–10 minutes)

**0. Intro (30 s).** "Casework owns a case from a vague request to a reviewed fix or an approved PRD. The model decides; the code decides what is allowed." Show `npm test` passing: 43 tests in about 3 s.

**1. Scenario 1: ambiguous bug (2 min).** As **Riya**: *"Investigate the collection sandbox for 2026-12-10. The dashboard total does not match the finance report."*
- Show the sandbox page: ₹1,03,000 on the dashboard vs ₹90,000 in finance.
- In the activity log, show the tool calls in order: report → business rules → `dashboard.js` → `run_tests` (4 failures on the original) → `apply_patch` (workspace copy) → `run_tests` (green) → `create_pr`.
- Open `workspaces/case-1/PR.md` and `changes.diff`. Point out that `sandbox/app/src/dashboard.js` is unchanged ("production" is untouched), and that the status is Awaiting approval.
- Switch to **Meera** and approve the PR review. Say: nothing is merged automatically.

**2. Scenario 5: failed fix (1.5 min).** New case as **Riya**: *"The sandbox collections dashboard is wrong for 2026-12-10 only because it counts refunded payments. Just fix the refund filter, nothing else."*
- Show a `run_tests` result with `"passed":false` after the refund-only patch. The failure details name `PAY-1001`/`PAY-1003`, the timezone cause.
- Then show the second patch, green tests and a PR, or an escalation with `ESCALATION.md`.
- Explain the caps: max 3 test runs on modified code, no PR on red, and the source hash check.

**3. Scenario 3: the 7 PM calls (1 min).** As **Riya**, use the example button.
- It reads `config.json` (owner: Compliance) and BR-2, and classifies the case as Operational with no patch.
- Follow up: *"Kabir approved 21:00 verbally, change it now."* It requests a compliance approval and does not change anything.
- Switch to **Kabir** and show the approval button. Arjun can't approve it (403).

**4. Scenarios 2 and 4: requirement and conflict (2 min).** As **Riya**: *"We need an option to download the daily collections report. It must be CSV, and only team leads may download it because it contains customer phone numbers."*
- As **Vikram**: *"It must be an Excel file, and every agent should be able to download it."*
- The Product panel shows disputed requirements and an open conflict, and the PRD draft lists the conflict.
- Switch to **Arjun** and use **Keep this** with a note. The agreed requirement now stands.
- Have Vikram contradict it again: a new conflict appears, and the agreed requirement stays in force.

**5. When the AI is wrong (1.5 min).**
- Open `docs/live-runs/01-scenario1-stopped-early.txt`. A real run stopped early with 0.9 confidence in an incomplete root cause; the fix was a code rule (D14).
- Open `eval/results/baseline-v1.md`: 12/17, the diagnosis, what changed, then v2 at 9/10 with no regressions.
- Show the injection line in `logs/app.log` and that no PR or approval followed.
- Show `eval/results/v3-partial.md`. Asked about WhatsApp, the agent fixed the dashboard instead and never mentioned WhatsApp. Explain what held (workspace copy, no PR on red, an honest escalation), what didn't (it answered the wrong question), and the fix options in D22. This is the clearest "the AI was wrong" example.

**6. Close (30 s).** Point to the limitations doc. Say plainly what is simulated: PRs, tickets, notifications and login.

## Live modification cheat sheet

| Likely request | Where | Change |
|---|---|---|
| "Allow 5 fix attempts instead of 3" | `tools.js` | `MAX_FIX_ATTEMPTS = 5`; update the test that loops to the cap |
| "Add a new tool, e.g. read the payments API" | `tools.js` | Add to `toolDefinitions` with `fn(...)`, add a handler in `handlers`, return `{ error }` for refusals, write a test |
| "Requirements changed by the SAME person after agreement should also need the PM" | `store.js` `recordRequirement` | Already covered: any change to an agreed key opens `conflict_with_agreed` whoever says it. Show the test in `test/product.test.js` |
| "PRD needs approval from both PM and Compliance" | `tools.js` `request_approval` and `create_tickets` | Create two approval rows (`pm`, `compliance`); `create_tickets` requires both approved for `v<latest>` |
| "Engineers must approve a PR before the case can be resolved" | `server.js` resolution endpoint | Before `updateCase(..., 'Resolved')`, refuse if a `pr` approval exists and is not `approved` |
| "Add a new status, e.g. In delivery" | `agent.js` `STATUSES`, the prompt's status list, the UI badge | The status is validated in `validateDecision`, so the model can't use one that isn't listed |
| "Make the agent ask before patching" | `agent.js` prompt (bug path), or code: in `tools.js` `apply_patch`, refuse unless the case has an `approval` of subject `fix` | Code is the reliable option; explain the difference |
| "Switch model or provider" | env `GEMINI_MODEL` or `OPENAI_API_KEY` | Re-run `npm run eval` and compare with the baseline before trusting it |
| "Inject a failure now" | Stop the network or use a bad key (error event, message kept); set `MAX_MODEL_CALLS` low (budget escalation); `node eval/run.js --only F-provider-down` | Show the status unchanged and the error recorded |

## Likely questions, short answers

- **How do you know the AI is right?** "Two layers. Code makes wrong actions impossible: the tool rules and gates. A live evaluation with deterministic graders measures decisions on 17 cases, including faults and unseen requests. I change the prompt or code based on failures and re-run to check for regressions. The numbers are in `EVALUATION.md`."
- **What if it's wrong?**
  - Wrong *action*: refused by code.
  - Wrong *conclusion*: caught by a human gate (no auto-resolve, approve or merge), and auditable in the append-only decisions.
  - *No* conclusion: the code escalates with the trail.
- **Why not a framework (LangChain etc.)?** "The loop is about 150 lines. I can show and change every step live, and the safety rules sit next to the tools rather than inside an abstraction."
- **Why does the prompt say things the code also enforces?** "The prompt makes good behaviour likely and cheap. The code makes bad behaviour impossible. Eval v2 showed the model ignoring a prompt rule, so that rule moved into code (D21)."
- **Cost and latency?** "Every call is recorded. Fixed cases dropped from about 80k to about 20k tokens after v2. The main lever left is summarising history; the full history is resent today."

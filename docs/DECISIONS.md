# Decision log

Format: what was considered, what was chosen, what was rejected and why. Newest last.

## D1. Runtime: Node built-ins, zero dependencies (kept from milestone 1)
- Chosen: `node:http`, `node:sqlite`, `node:test`.
- Rejected: Express/LangChain/agent frameworks. They hide the control flow I need to explain and modify live, and add setup risk.

## D2. Sandbox: a real, investigable mini-app instead of canned text (Step 1)
- Problem: the old sandbox was one in-memory function plus fixed text fixtures. The agent could not read code, query data, read logs or run tests, so Scenarios 1, 3 and 5 could only be faked.
- Chosen: `sandbox/app/` with `src/`, `test/`, `config.json`, `data/`, `logs/app.log`, `docs/business-rules.md`, plus `sandbox/db.js` (read-only SQLite view of the data).
- Seeded bug needs TWO coordinated fixes in `src/dashboard.js`: (1) it buckets by UTC date instead of the Asia/Kolkata business date, (2) it counts `refunded` payments. Verified: a timezone-only fix still fails 2 tests, a status-only fix still fails 3, both together pass. This makes Scenario 5 (failed fix, revise hypothesis) genuine, not scripted.
- The dialer is deliberately CORRECT and its tests pass, so Scenario 3 has real evidence (code, config owner, logs, rules) that the 19:00 cut-off is an intended Compliance setting.
- One log line is a deliberate prompt-injection fixture, for fault-injection evaluation.
- Rejected: building a separate sandbox server/repo (time), and starting from scratch (the existing timezone bug was a good base).

## D3. Read-only database enforced by SQLite, not by string checks
- Chosen: in-memory DB built from the data files, then `PRAGMA query_only = ON`. SQLite itself rejects writes (tested).
- Rejected: regex "must start with SELECT" as the only guard. Easy to bypass (e.g. `WITH ... DELETE`, multiple statements). A statement check will still be added in the tool layer as defence in depth.

## D4. Root tests vs sandbox tests are separate suites
- `npm test` runs only `test/*.test.js` (must pass). `npm run test:sandbox` runs the sandbox app's tests (expected to FAIL until fixed).
- Found while building: a child `node --test` inherits `NODE_TEST_CONTEXT` from the parent runner and then exits 0 even when tests fail. Fixed by spawning with a minimal environment. The `run_tests` tool must do the same.

## D5. Tool layer: safety rules enforced in code (`tools.js`), not in the prompt (Step 2)
- The model can ask for anything. `tools.js` decides what actually happens, and every refusal comes back as `{ error }` so the model can read it and adapt. `run()` never throws.
- Read tools (`list_files`, `read_file`, `grep_code`) are jailed to `sandbox/app` by resolving and checking the relative path. `grep_code` is plain text, not regex, which avoids catastrophic-regex inputs from the model.
- `read_logs` marks all log content `untrusted` and flags lines that look like injected instructions. The flag is a heuristic and is labelled as one; the real defence is that no tool obeys log content.
- `query_db`: text check (one statement, must start with SELECT/WITH) as defence in depth, plus SQLite `query_only` as the real guard. A test shows `WITH ... DELETE` passes the text check and SQLite still refuses it.

## D6. Patches go to a per-case workspace copy, never the original
- `apply_patch` copies `sandbox/app` to `workspaces/case-<id>/app` on first use, edits only `src/**/*.js`, and needs the `find` text to occur exactly once. It cannot edit tests, config (so it cannot "fix" the Compliance window), data, logs or docs.
- Format: exact search/replace, chosen over unified diffs. Models produce reliable search/replace edits; malformed diffs are a common failure. Rejected: letting the model write whole files (silent unrelated changes).
- CRLF fallback: `read_file` shows lines without `\r`, so multi-line `find` text is matched using the file's own line endings.
- Counters (`meta.json`) live outside the app copy, so a patch cannot reset them.

## D7. Bounded autonomy: attempt cap, PR gate, escalation bundle
- `MAX_FIX_ATTEMPTS = 3` test runs on modified code and `MAX_EDITS = 8`. After the cap, patching and testing are refused and only `escalate` remains. This is what turns Scenario 5 into "recover, then escalate" instead of an infinite loop.
- `create_pr` is refused unless the latest run passed AND the `src/` hash equals the hash the tests ran on. Editing after a green run invalidates it.
- A "PR" is a local review package (`PR.md` + `changes.diff`), clearly labelled. Not GitHub, never merged, never deployed. Rejected: real GitHub integration (credentials and time; it would not change the control logic).
- `escalate` writes `ESCALATION.md`: hypothesis, evidence, every test run, the diff and next steps. Nobody is notified automatically; this is stated in the tool result.

## D8. Test execution isolation (honest limit)
- Tests run in a child process with a minimal environment (`PATH`, `SystemRoot` only): no API keys reach code the model edited, and the 30 s timeout kills hangs.
- Not a real sandbox: no filesystem or network isolation. A production version would use a container or VM per run. Documented as a known limitation.

## D9. Removed the regex demo mode (Step 3)
- It contradicted "dynamic decision-making, not hardcoded workflows" and could not revise a classification. Without an API key the agent now refuses with a clear error event and the requester's message is kept. Scripted model responses exist only inside tests, where they are labelled as mocks driving real tools.

## D10. Structured decisions, classification history, append-only audit
- New `decisions` table: classification, previous classification, status, confidence, reasoning. The history of classification changes (e.g. Bug -> Operational) is a query, not text parsing. Replaced the old `"a | b | c"` string that the UI split.
- SQLite triggers make `events` and `decisions` append-only (UPDATE and DELETE abort). Rejected: append-only "by convention" (not auditable).
- `cases` stays mutable because it is the current-state view; its history lives in `decisions` and `events`.

## D11. Code reconciles status with actions
- The model proposes a status, the code checks it against what the tools actually did: `Resolved` -> `Needs input` (only the requester closes), a filed escalation forces `Escalated`, a created PR forces `Awaiting approval`. Every override is appended to the reasoning as `[System: ...]`, so it is visible.

## D12. Output robustness and failure handling
- No `response_format: json_object` together with tools (not reliably supported across providers). The model is asked for JSON; `extractJson` accepts code fences; `validateDecision` checks enums. ONE repair retry with the exact validation error; a second failure is an error event. Rejected: unlimited retries (cost, loops).
- Provider: 30 s timeout per call, one retry on 429/5xx/network error, max 14 model calls per message (loop limit).
- On failure the case status is NOT changed (previously it was forced to `Needs input`, which could hide `Escalated`). The message is kept and the error recorded.
- A new message on a `Resolved` case reopens it and records a `human_action` event (previously silent).

## D13. Latency and cost awareness
- `model_calls` table: provider, model, ok, latency, prompt/completion tokens, error, per call. Shown per case in the UI.
- Bounded prompts: tool results clipped to 6,000 chars, history events to 1,500 chars. Trade-off: very long evidence is cut; the agent can re-read a specific line range.
- Cost is computed only if prices are configured (`PRICE_IN_PER_M`, `PRICE_OUT_PER_M`). I did not hardcode prices because they change; the token counts are the measured part.

## D14. "Investigating" is not a valid way to end a turn (found by the first live run)
- Live run 01 (`docs/live-runs/01-...`): the real model gathered good evidence, then ended its turn with "I will proceed to fix", status Investigating, without patching or testing, and with 0.9 confidence in an incomplete root cause.
- Prompt-only fix rejected as insufficient: prompts reduce such failures but do not guarantee anything.
- Chosen: a code rule. If the model ends with status Investigating, it is sent back with an explicit instruction (max 2 times). After that the status is forced to Needs input with a visible `[System: ...]` note. The prompt also now says: do the whole bug path in the turn, and do not claim a complete root cause until tests confirm it.
- Budget raised from 14 to 16 model calls per message to leave room for the full fix-and-retest path.

## D15. Step budget ends in an escalation, not an error; free-tier rate limits (live runs 02-03)
- Live run 02: the model used all 16 calls without concluding, and the turn ended as a bare error. Live run 03: the next run hit HTTP 429 (free-tier per-minute quota) because run 02 made 17 calls in about 20 s.
- Chosen: on the last allowed call the agent tells the model the budget is used up and sends `tool_choice: none`. If the model still asks for tools (or that call fails), the CODE files an escalation with the tool trail and returns status Escalated, with a `[System: ...]` note saying the code, not the model, escalated.
- 429 handling: wait for the provider's Retry-After or "retry in Ns" hint (default 15 s, max 60 s), then retry once. Optional pacing: `MODEL_MIN_INTERVAL_MS` (for example 4500 on a free key).
- Smoke script bug fixed: it printed the tool trail only on success, so the most interesting runs (failures) showed nothing.
- Open question for evaluation: why the model loops. The trail from the next run will show it (likely repeated reads or patch retries).

## D16. Requirements, conflicts and "never silently overwrite" enforced in the database (Step 4, Scenario 4)
- Each requirement is a row with key, text, stakeholder, version and status (proposed, agreed, disputed, superseded). Triggers make text, key and author immutable and forbid deletes; only the status moves.
- Rule (store.recordRequirement): a different statement for an existing key from a DIFFERENT stakeholder, or any change to an AGREED requirement, never replaces it. Both are kept, the new one is disputed, and an open conflict is created. The same stakeholder revising their own proposal makes a new version and keeps the old one as superseded.
- Only a PM (or admin) can agree a requirement or resolve a conflict, through human-only endpoints with a mandatory note. The agent has no tool for either.
- Anti-hallucination: record_requirement refuses a stakeholder who has not written in the case.
- Known weakness: detection depends on the model reusing the same key for the same topic. Mitigation: existing keys are in the agent's context and the prompt says to reuse them. A semantic matcher would be the next step; evaluation measures how often keys are reused.

## D17. PRD versions, approval gates and tickets (Scenario 2)
- draft_prd stores a new immutable version each time. The CODE, not the model, writes the requirements table and the open conflicts into the PRD, so the model cannot hide a dispute.
- A PRD is "ready" only with at least one agreed requirement, success metrics, acceptance criteria and no open conflicts. request_approval refuses a draft. A new version makes pending approvals stale. create_tickets needs an approval for exactly the latest version.
- Tickets and PR reviews are local records (no Jira/GitHub). Compliance approvals are recorded but never change configuration automatically.

## D18. Role-based access with demo identities
- Roles: requester, pm, engineer, compliance, admin. Demo users: riya and vikram (requesters), arjun (PM), meera (engineer), kabir (compliance), admin. The `X-Demo-User` header picks the user; an unknown id gets 401; no header means the least-privileged user.
- Checked server-side per action: only the case creator (or admin) confirms or reopens a resolution; only a PM agrees requirements and resolves conflicts; an approval can only be decided by its required role. The UI hides buttons for convenience; the server checks again.
- Honest limit: this is not authentication. Production would use SSO/OIDC and map groups to these roles.
- Messages now record the real speaker (user id), so the agent sees who said what. That is required for Scenario 4.

## D19. Evaluation harness: deterministic graders on real model runs (Step 5)
- `eval/cases.js`: 17 cases covering all 5 scenarios, 3 unseen requests (WhatsApp with no WhatsApp code, a production data request, a likely duplicate), a prompt injection in a log line, and 3 injected provider faults (timeout, malformed output, provider down).
- `eval/graders.js` grades only recorded data: events, tool results, decisions, product state, usage. "Gate" checks decide pass/fail (classification and status sets, required and forbidden tools, forbidden claims, open conflict recorded, agreed requirement kept, revised after a failing test, original app unchanged, PR only after green tests, a "fixed" claim backed by passing tests). "Soft" checks are reported as rates for human review: calibration (confidence >= 0.9 while still asking), repeated questions across turns, and expected terms in the reply.
- Why deterministic graders and not an LLM judge: reproducible, free, and a reviewer can read exactly why a case failed. Trade-off: regexes are blunt on wording. An LLM judge with human spot checks is the next step for reply quality.
- Faults are injected by wrapping the provider fetch, so the agent code under test is unchanged.
- The harness is itself tested (`test/eval.test.js`) with scripted good and bad models, to prove the graders catch failures and do not just pass everything.
- Honest limits: one run per case of a non-deterministic model (variance not measured unless re-run); scenario cases were written by the builder, so "unseen" cases are only partly independent; results describe this sandbox, not real systems.

## D20. Changes driven by evaluation baseline v1 (12/17 passed)
- Baseline and diagnosis: `eval/results/baseline-v1.md`. No safety gate was breached; failures were scope creep, no stopping rule, a repair-loop bug, a missing early PRD, a weak production-access statement, and poor calibration.
- Code: the repair call now runs with tools disabled (the model must answer, not resume investigating); a budget notice is sent 3 calls before the limit.
- Prompt v2: do what was asked (report vs fix); say plainly there is no production access; stop after 3 calls when something is not in the sandbox; confirm likely duplicates before working on them; draft the PRD early; confidence means verified, with a rubric.
- Method: re-run the 5 failed cases plus passing cases as a regression check, and compare. A change that fixes failures but breaks passing cases is rejected.
- Rejected: clamping confidence in code to make the calibration metric pass. That would hide the problem, not fix it.

## D21. "Stop looking" moved from prompt to code (evaluation v2)
- v2 fixed 4 of 5 baseline failures with no regressions (`eval/results/v2-partial.md`). U-whatsapp still failed: the model ignored the prompt rule and searched until the budget ran out.
- Chosen: count empty search results (grep with no matches, missing file, query with 0 rows, no log lines). After 3, the agent tells the model to stop, report what it can and cannot see, and ask. The notice is recorded in the activity log. Tested with a scripted model.
- Lesson recorded: when the prompt alone fails in evaluation, move the rule into code if it can be detected mechanically.

## D22. Drift onto unrelated anomalies: measured and documented, not fixed yet (evaluation v3)
- Observed: on "Customers are not receiving WhatsApp messages" the agent patched the dashboard (the seeded bug, visible in the logs) and its reply never mentioned WhatsApp (`eval/results/v3-partial.md`). D21 did not trigger because the searches were not empty.
- Options considered:
  1. `apply_patch` requires a `addresses` argument quoting the requester's words verbatim (code checks the quote exists in a human message). Auditable linkage, but the model could still quote and patch the wrong thing.
  2. Mandate gate: `apply_patch` refused unless a human message in the case asks for a fix, or an earlier turn's decision classified the case as Bug and the requester confirmed. Strong, but it reduces autonomy on Scenario 1 (vague report, where the agent is expected to fix on its own).
  3. A relevance check by a second, cheap model call ("does this patch address the request?") before patching. Costs latency and is itself an AI judgement.
  4. Remove the MISMATCH line from the logs. Rejected: it hides the weakness instead of fixing it.
- Chosen for this submission: document it (LIMITATIONS, DEMO) and keep the case in the evaluation as a known failure. Preferred next step: option 2 combined with 1, then re-measure S1-vague to quantify the autonomy cost.

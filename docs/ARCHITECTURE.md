# Architecture

## One idea

**The model proposes, the code disposes.** The LLM chooses what to investigate, which hypothesis to test and what to tell people. Deterministic code decides:
- what any tool is allowed to do
- whether an output is valid
- what status a case is actually in
- which actions need a human

That split is what makes the system defensible when the model is wrong.

## Components

```text
Browser (vanilla JS)
   |  X-Demo-User header (demo identity)
   v
server.js -- auth.js: who is asking, can(user, action)
   |  human-only endpoints: resolve/reopen, agree requirement, resolve conflict, decide approval
   |  message endpoint -> runs the agent for that case (one run per case at a time)
   v
agent.js  -- bounded tool loop (max 16 model calls per message)
   |  builds context: participants, product state, earlier decisions, full event history (clipped)
   |  calls the provider (Gemini or OpenAI via the OpenAI-compatible API; timeout, retry, pacing)
   |  validates the final JSON (one repair retry, tools disabled), reconciles status with actions
   v
tools.js  -- every capability and its rules
   |  read:    list_files, read_file, grep_code (jailed to sandbox/app), read_logs (untrusted)
   |  data:    query_db (one SELECT, SQLite query_only), inspect_sandbox_collections
   |  change:  apply_patch (per-case workspace copy, src/*.js only), run_tests (stripped env, timeout)
   |  hand-off: create_pr (only after green tests on the current code), escalate (evidence bundle)
   |  product: record_requirement, draft_prd, request_approval, create_tickets (all gated)
   v
store.js  -- SQLite (node:sqlite)
      cases (current state) | events, decisions (append-only by trigger) | model_calls
      requirements (text immutable by trigger) | conflicts | prds (append-only) | approvals | tickets

sandbox/app  -- the fictional investigation target (never modified; patches go to workspaces/case-N/app)
eval/        -- live evaluation: cases, deterministic graders, fault injection, results
```

## Request flow (one message)

1. The server identifies the user, checks the permission, stores the message as an event (actor = user id) and starts the agent. A busy case returns 409.
2. The agent sends the system prompt plus a context block: the case, participants and roles, product state, earlier decisions, and the event history.
3. The model either calls tools or answers. Each tool call goes through `tools.js`, which returns a result or `{ error }`. Refusals are information the model can act on. Every call and result is stored as an event.
4. Code guards inside the loop:

   | Guard | Effect |
   |---|---|
   | Status `Investigating` | sent back to work, max 2 times |
   | 3 empty searches | told to stop looking |
   | 3 calls left | budget notice |
   | Last call | tools disabled |
   | Budget exhausted | code files an escalation with the tool trail |

5. The final JSON is validated, with one repair. Then the status is reconciled:
   - Resolved is never allowed from the AI
   - an escalation filed forces Escalated
   - a PR created or an approval requested forces Awaiting approval
6. The decision (classification, previous classification, status, confidence, reasoning) is appended. The reply is stored. If anything throws, an error event is stored, the status is left alone and the message is kept for retry.

## How each scenario is handled

| Scenario | Mechanism |
|---|---|
| 1. Ambiguous bug | Tools to reproduce (report, DB, logs, tests), read code, patch the workspace copy, run tests, PR or escalate. The seeded bug has two causes. |
| 2. Ambiguous requirement | Discovery prompt; `record_requirement` per statement; `draft_prd` early and versioned. The code writes requirements and conflicts into the PRD. Ready only with an agreed requirement, metrics, acceptance criteria and no conflicts. Then PM approval, then tickets. |
| 3. Incorrect classification | Evidence (config owner, business rule, CALL_BLOCKED logs, a correct dialer whose tests pass) leads to Operational. The classification history is stored. Config can't be patched. A compliance approval can be requested but never changes config. |
| 4. Conflicting information | A different statement from a different stakeholder, or any change to an agreed requirement, creates a disputed row plus an open conflict and never overwrites. Only the PM resolves it, with a note. |
| 5. Failed fix | `run_tests` returns failure details. Max 3 test runs on modified code, then patching is refused and only escalation remains. The PR gate checks the source hash the tests ran on. |

## Trade-offs

| Choice | Why | Cost |
|---|---|---|
| No frameworks | Control flow is visible and easy to change live | More hand-written plumbing |
| Full history in each prompt (clipped) | Simple and complete context, no retrieval errors | Tokens grow with the case. Eval shows 5–100k tokens per case. Next step: summarise old turns |
| Search/replace patches | Reliable for LLMs, exact-match check | Multi-file refactors need several edits |
| Deterministic graders | Reproducible, free, explainable failures | Blunt on wording; reply quality needs human or LLM-judge review |
| SQLite triggers for audit | Append-only is enforced, not a convention | Not tamper-proof against someone with file access |
| Local PR/ticket packages | No credentials needed, same gating logic | Not a real GitHub or Jira integration |
| One agent run per case at a time | No races on case state | Long runs (up to about 1–2 min) block that case |

## Observability

- Every tool call, refusal, nudge, repair, escalation and human action is an event.
- Every decision row records the classification change.
- Every provider call records latency, tokens and errors in `model_calls`, shown per case in the UI and summed by the eval.

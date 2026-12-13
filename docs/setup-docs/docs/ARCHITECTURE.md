# Casework: architecture and design

Companion documents:

| Document | Contents |
|---|---|
| `docs/DECISIONS.md` | decision log D1–D22: options considered, rejected and chosen |
| `docs/LIMITATIONS.md` | what is not built or is simulated |
| `EVALUATION.md` | how quality is measured, and the results |
| `docs/DEMO.md` | demo script and live-change cheat sheet |

---

## 1. Problem and goals

Business users raise vague requests ("the dashboard is wrong", "we need AI for productivity"). Today each one needs several conversations with product and engineering before anyone can act. Casework takes ownership of a request:

1. Understand it and gather context, asking only what tools cannot answer.
2. Classify it (Bug, Feature, Enhancement, Operational, Duplicate) and revise the classification when evidence changes.
3. Follow the right path:
   - **bug:** reproduce, find the root cause, fix in isolation, test, open a PR or escalate
   - **product:** discovery, requirements, a versioned PRD, approval, tickets
   - **operational:** identify the owner and the approval needed
4. Hand off to humans at defined gates, and keep an auditable record of every decision and action.

**Design goals, in priority order:**
1. **Safe when the model is wrong.** No unauthorised change, no silent overwrite, no false closure.
2. **Dynamic, not scripted.** The model chooses the investigation; no case follows a fixed questionnaire.
3. **Explainable and auditable.** A reviewer can reconstruct why every decision was made.
4. **Measurable.** Behaviour is evaluated on real model runs, and changes are compared against a baseline.
5. **Simple enough to change live.** No frameworks, zero dependencies, small files.

**Non-goals for this prototype:**
- real integrations (GitHub, Jira, Slack)
- production authentication
- multi-tenant deployment
- learning from feedback

All of these are listed in `docs/LIMITATIONS.md`.

---

## 2. Core principle: the model proposes, the code disposes

| The model (Gemini or OpenAI) decides | Deterministic code decides |
|---|---|
| What to investigate next, which tool to call | What each tool is allowed to do, and refuses everything else |
| Hypotheses, root cause, the patch content | Where a patch may go (a workspace copy, `src/*.js` only) and how many attempts it gets |
| Classification and proposed status | Whether the output is valid; the real status, reconciled with actions |
| Questions to ask, PRD wording | That conflicts are recorded, and that PRD readiness and approvals are gated |
| When it thinks it is done | Step budget, continue-nudges, stop-looking, forced escalation |

**Why:** a prompt is a request, and code is a rule. The evaluation showed it directly. In eval v2 the model ignored a prompt rule ("stop after 3 searches"), so the rule moved into code (D21). Prompts make good behaviour likely and cheap; code makes bad behaviour impossible.

---

## 3. System overview

```mermaid
flowchart TB
  UI["Browser UI<br/>(vanilla JS)"] -->|"HTTP + X-Demo-User"| S["server.js<br/>routing, permission checks,<br/>human-only endpoints"]
  S --> A["auth.js<br/>users, roles, can()"]
  S -->|"message"| AG["agent.js<br/>bounded tool loop,<br/>validation, reconciliation"]
  AG -->|"chat completions + tools"| LLM["LLM provider<br/>Gemini / OpenAI"]
  AG --> T["tools.js<br/>all capabilities and their rules"]
  T --> SB["sandbox/app<br/>(read-only original)"]
  T --> WS["workspaces/case-N/app<br/>(patched copy)"]
  T --> DB["sandbox/db.js<br/>read-only SQLite view"]
  T --> ST
  S --> ST["store.js<br/>SQLite: cases, events, decisions,<br/>model_calls, requirements, conflicts,<br/>prds, approvals, tickets"]
  AG --> ST
  EV["eval/run.js<br/>live evaluation + graders"] --> AG
```

| Component | Responsibility | Key file |
|---|---|---|
| UI | Conversation, case details, classification history, usage, product panel, activity log, demo user picker | `public/app.js` |
| Server | Local-only HTTP API, host and origin checks, CSP, identity, per-action permissions, one agent run per case at a time, error capture | `server.js` |
| Auth | Demo users and roles; `can(user, action)` | `auth.js` |
| Agent | System prompt, context building, provider calls, tool loop, code guards, output validation and repair, status reconciliation | `agent.js` |
| Tools | Every capability exposed to the model, with its safety rules | `tools.js` |
| Store | Persistence and database-level invariants (append-only, immutable requirements) | `store.js` |
| Sandbox | The fictional application under investigation, with a seeded bug | `sandbox/app/` |
| Evaluation | 17 multi-turn cases, deterministic graders, fault injection, results | `eval/` |

**Stack:** Node.js 22.13+ or 23.4+, built-ins only (`node:http`, `node:sqlite`, `node:test`, `node:child_process`), and a vanilla JS front end. There are no npm dependencies.

---

## 4. Request lifecycle (one message)

```mermaid
sequenceDiagram
  participant U as User (demo identity)
  participant S as server.js
  participant A as agent.js
  participant L as LLM
  participant T as tools.js
  participant D as store (SQLite)
  U->>S: POST /api/cases/:id/messages
  S->>S: identify user, can(case.message), case not busy
  S->>D: append event (message, actor = user id)
  S->>A: respond(caseId)
  A->>D: read case, participants, product state, decisions, events
  loop up to 16 model calls
    A->>L: system prompt + context + tool definitions
    alt tool calls
      L-->>A: tool_calls
      A->>T: run(name, args)
      T-->>A: result or { error }
      A->>D: append event (tool, args, result)
      A->>A: guards: empty-search count, budget notice
    else final answer
      L-->>A: JSON decision
      A->>A: validate (1 repair, tools off), nudge if Investigating, reconcile status
    end
  end
  A-->>S: decision + reply
  S->>D: append decision (previous classification), events (decision, reply)
  S-->>U: case view (events, decisions, usage, product state)
```

If anything throws (provider down, validation failed twice), the server appends an error event and **does not change the case status**. The user's message is already stored, so they can retry.

---

## 5. The agent loop in detail

### 5.1 Context sent to the model

| Part | Content | Bound |
|---|---|---|
| System prompt | role, ground rules, classification definitions, bug, operational and product paths, conflict and approval rules, confidence rubric, output schema | fixed (prompt version recorded by hash in eval results) |
| Case header | id, title, raised by, current classification and status | – |
| Participants | user ids with names, titles and roles; who the PM and Compliance are | – |
| Product state | requirements (id, key, version, status, stakeholder, text), open conflicts, PRD version and readiness, approvals, tickets | – |
| Earlier decisions | classification, previous classification, status, confidence, reasoning | – |
| Event history | every message, tool call, error and human action, with actor and time | each event clipped to 1,500 characters |

Tool results are clipped to 6,000 characters before they go back to the model. History is sent in full on every call. That's simple and complete, but cost grows with the case (see §11).

### 5.2 Guards inside the loop (all in code)

| Guard | Trigger | Effect |
|---|---|---|
| Step budget | 16 model calls per message | Budget notice 3 calls before the limit; last call has `tool_choice: none`; if it still asks for tools, or fails, **the code files an escalation** with the tool trail (D15) |
| Continue-nudge | Model ends a turn with status `Investigating` | Sent back with "you are not finished", max 2 times, then forced to `Needs input` with a visible note (D14) |
| Stop-looking | 3 empty search results (no grep matches, missing file, 0 rows, no log lines) | Told to stop, report what it can and can't see, and ask (D21) |
| Output repair | Final reply not valid JSON or fails enum checks | One retry with the exact validation error **and tools disabled**; a second failure is an error (D12, D20) |
| Provider resilience | Timeout (30 s), network error, 429, 5xx | One retry; a 429 waits for the provider's retry hint (default 15 s, max 60 s); optional pacing via `MODEL_MIN_INTERVAL_MS` |

### 5.3 Status reconciliation (code overrides the model)

| Condition | Final status | Visible note |
|---|---|---|
| Model says `Resolved` | `Needs input` | "Only the requester can confirm a resolution." |
| An `escalate` tool call succeeded | `Escalated` | "...because an escalation was filed." |
| A `create_pr` succeeded | `Awaiting approval` | "...because a PR awaits human review." |
| A `request_approval` succeeded | `Awaiting approval` | "...because an approval was requested." |

Every override is appended to the reasoning as `[System: ...]`, so the audit trail shows that code made the change, not the model.

---

## 6. Tool layer

All tools live in `tools.js`. `run()` never throws: every refusal returns `{ error }`, which the model reads and adapts to.

| Tool | Purpose | Rules enforced in code |
|---|---|---|
| `list_files`, `read_file`, `grep_code` | Read the sandbox app (or the case workspace if one exists) | Path jail (no `..`, no absolute or drive paths); 20 KB file limit; 200 lines per read; plain-text search, no regex |
| `read_logs` | Read application logs | Every result marked `untrusted`; lines that look like injected instructions are flagged (heuristic, labelled as such) |
| `query_db` | Inspect payments, call attempts and config | One statement; must start with SELECT or WITH; the database is opened with SQLite `query_only` so writes fail even if the text check is bypassed; 100-row cap |
| `inspect_sandbox_collections` | Dashboard vs finance totals for a date | The date must appear in a human message (no guessed dates) |
| `run_tests` | Run the sandbox test suite | Child process, minimal environment (no API keys), 30 s timeout; returns failing test names and details; counts attempts on modified code |
| `apply_patch` | Edit code | Only `src/**/*.js`, only in `workspaces/case-N/app` (copied on first use); `find` must match exactly once; CRLF-aware; max 8 edits; refused after 3 test runs on modified code |
| `create_pr` | Package changes for review | Refused unless the latest test run **passed** and the `src/` hash equals the hash the tests ran on; writes `PR.md` and `changes.diff`; creates a pending engineer approval |
| `escalate` | Hand over to an engineer | Writes `ESCALATION.md`: hypothesis, evidence, every test run, diff, next steps |
| `search_cases` | Possible duplicates | Keyword overlap with filler words removed; "not proof of duplication" |
| `record_requirement` | Record what a stakeholder stated | Kebab-case key; the stakeholder must be someone who wrote in this case; conflict rules in §8 |
| `draft_prd` | New PRD version | Code writes the requirements table and open conflicts into the PRD; readiness is computed by code |
| `request_approval` | PRD approval (PM) or compliance change (Compliance) | A PRD must be ready; a compliance approval never changes config |
| `create_tickets` | Engineering tickets | Only from an **approved latest** PRD with no open conflicts; 1–10 tickets |

**Patch isolation.** The original `sandbox/app` stands in for production and is never written to. Each case gets its own copy under `workspaces/case-N/app`. Attempt counters live in `workspaces/case-N/meta.json`, outside the copy, so a patch can't reset them.

---

## 7. Bug resolution path (Scenarios 1 and 5)

```mermaid
flowchart TD
  R["Report"] --> E["Expected vs actual<br/>read business rules"]
  E --> P["Reproduce<br/>report, query_db, read_logs, run_tests"]
  P --> C["Root cause in src/<br/>read_file, grep_code"]
  C --> F["apply_patch<br/>(workspace copy only)"]
  F --> T["run_tests"]
  T -->|pass| PR["create_pr<br/>(gate: green on current hash)"]
  PR --> AA["Awaiting approval<br/>engineer reviews"]
  T -->|fail| H{"attempts left?<br/>(max 3)"}
  H -->|yes| C2["Read failure details,<br/>revise hypothesis"] --> F
  H -->|no| ES["escalate<br/>(bundle: hypothesis, runs, diff)"]
  ES --> ESC["Escalated"]
```

**The sandbox makes this real, not scripted.** The seeded bug in `src/dashboard.js` has two causes: it groups payments by UTC date instead of the Asia/Kolkata business date, and it counts refunded payments. A timezone-only fix still fails 2 tests; a refund-only fix still fails 3. So when the model finds one cause, it really meets failing tests and has to revise (Scenario 5). The eval case `S5-wrong-assumption` forces this by having the requester insist on the refund-only fix.

---

## 8. Product path, requirements and conflicts (Scenarios 2 and 4)

### 8.1 Requirement rules (`store.recordRequirement`)

```mermaid
flowchart TD
  N["New statement<br/>(key, text, stakeholder)"] --> X{"live requirement<br/>for this key?"}
  X -->|no| P1["insert PROPOSED v1"]
  X -->|"same text"| U["unchanged"]
  X -->|"an AGREED one exists"| C1["insert DISPUTED<br/>agreed stays in force<br/>open conflict"]
  X -->|"PROPOSED by same person"| V["old -> SUPERSEDED<br/>insert PROPOSED v+1"]
  X -->|"PROPOSED by someone else"| C2["both -> DISPUTED<br/>open conflict"]
  C1 --> PM["PM resolves in the app<br/>(note required)"]
  C2 --> PM
  PM --> K["kept -> AGREED<br/>other -> SUPERSEDED"]
```

- **Never silently overwritten.** Database triggers forbid changing a requirement's text, key, stakeholder or version, and forbid deletes. Only the status moves.
- **Only a PM (or admin) can agree a requirement or resolve a conflict,** through human-only endpoints. The agent has no tool for either.
- **Anti-hallucination.** A requirement can only be credited to a person who actually wrote in the case.

### 8.2 PRD, approval, tickets

```mermaid
flowchart LR
  D["draft_prd<br/>(new immutable version)"] --> R{"ready?<br/>agreed req + metrics +<br/>acceptance criteria +<br/>no open conflicts"}
  R -->|no| D
  R -->|yes| A["request_approval prd<br/>(PM, for this version)"]
  A --> Q{"PM decision"}
  Q -->|rejected| D
  Q -->|approved| TK["create_tickets<br/>(only for the approved latest version)"]
```

- A new PRD version makes pending approvals of earlier versions **stale**, so an approval always refers to one exact version.
- The PRD's requirements and conflicts sections are written by code from the database, so the model can't leave out a dispute.

---

## 9. Case status model

```mermaid
stateDiagram-v2
  [*] --> Investigating: case created
  Investigating --> NeedsInput: agent needs facts
  Investigating --> AwaitingApproval: PR or approval requested
  Investigating --> Escalated: escalate / budget exhausted
  NeedsInput --> Investigating: new message
  AwaitingApproval --> Investigating: new message
  Escalated --> Investigating: new message
  NeedsInput --> Resolved: requester confirms (human only)
  AwaitingApproval --> Resolved: requester confirms (human only)
  Escalated --> Resolved: requester confirms (human only)
  Resolved --> Investigating: reopen or new message (audited)
```

- **Statuses:** `Investigating`, `Needs input`, `Awaiting approval`, `Escalated`, `Resolved`.
- **`Resolved` is reachable only through the human resolution endpoint**, and only by the case creator or an admin.
- **A message on a resolved case reopens it** and records a `human_action` event.
- **Classifications:** `Unclassified`, `Bug`, `Feature`, `Enhancement`, `Operational`, `Duplicate`. Every change is stored as a decision row with `previous_classification`, for example Bug → Operational (Scenario 3).

---

## 10. Data model (`store.js`, SQLite)

| Table | Purpose | Mutability |
|---|---|---|
| `cases` | Current state: title, status, classification, `created_by`, timestamps | Mutable (current view) |
| `events` | Messages, tool calls with results, decisions, errors, human actions; `actor` = user id, `agent` or `system` | **Append-only** (triggers abort UPDATE and DELETE) |
| `decisions` | classification, previous_classification, status, confidence, reasoning | **Append-only** |
| `model_calls` | provider, model, ok, latency_ms, prompt and completion tokens, error | Insert-only by the app |
| `requirements` | key, text, stakeholder, status, version, supersedes_id | Text, key, author and version **immutable**; no deletes; status moves |
| `conflicts` | key, existing_id, incoming_id, status, kept_id, decided_by, note | Resolved once, by a PM |
| `prds` | version, ready, content | **Append-only** |
| `approvals` | subject (`prd`, `pr`, `compliance_change`), subject_ref, required_role, status, decided_by, notes | pending → approved, rejected or stale |
| `tickets` | prd_version, title, description, acceptance, status | Insert-only by the app |

**Migration:** tables are created `IF NOT EXISTS`, and `cases.created_by` is added to older databases automatically.

The **sandbox database** (`sandbox/db.js`) is separate: an in-memory copy of the sandbox data, opened with `PRAGMA query_only = ON`.

---

## 11. Cross-cutting concerns

### 11.1 Role-based access (`auth.js`, `server.js`)

| Action | requester | pm | engineer | compliance | admin |
|---|---|---|---|---|---|
| Create a case, send messages | yes | yes | yes | yes | yes |
| Confirm or reopen a resolution | only the case creator | only the case creator | only the case creator | only the case creator | yes |
| Agree a requirement, resolve a conflict | – | yes | – | – | yes |
| Decide a PRD approval | – | yes | – | – | yes |
| Decide a PR review | – | – | yes | – | yes |
| Decide a compliance change | – | – | – | yes | yes |

- Identity comes from the `X-Demo-User` header. An unknown id gets 401; no header means the least-privileged user.
- The UI hides buttons for convenience; the server checks every action again.
- **This is a labelled demo login, not authentication.**

### 11.2 Observability and audit
- Every tool call, refusal, nudge, repair, escalation and human action is an event with an actor and a time.
- Classification history is a query on `decisions`.
- Every provider call records latency, tokens and errors. The UI shows calls, tokens and seconds per case; the evaluation sums them per run.
- Generated artifacts (`PR.md`, `changes.diff`, `ESCALATION.md`) are kept per case under `workspaces/`.

### 11.3 Failure handling

| Failure | Behaviour |
|---|---|
| Provider timeout, network error, 429, 5xx | One retry (429 waits for the provider's hint); then an error event, message kept, status unchanged |
| Invalid model output | One repair with the validation error and tools off; then an error event |
| Model never concludes | Budget notice, final call without tools, then a code-filed escalation |
| Model ends while "investigating" | Nudged back to work twice, then `Needs input` |
| Fix keeps failing tests | Max 3 test runs on modified code, then only `escalate` is allowed |
| Prompt injection in data | Data is labelled untrusted in the prompt and in tool results; no tool can approve, resolve or merge, so injected instructions have nothing to act on |
| Concurrent messages on one case | 409 while the agent runs |

### 11.4 Security boundaries
- **Network:** the server binds to 127.0.0.1, checks host and origin, sends a strict CSP, and inserts user text with `textContent` (no HTML injection).
- **Code execution:** model-edited code runs only through `run_tests`, in a child process with a stripped environment and a timeout. **No file-system or network isolation;** production would need a container per run.
- **Data:** all data is fictional. Case content is sent to the model provider.

### 11.5 Latency and cost
- **Measured per call** in `model_calls`.
- **Typical cost** (eval v2): 4–7 calls and 13–27k tokens for policy and product turns; 14–16 calls and 80–105k tokens for a full fix-and-retest.
- **Levers already used:**
  - clipping tool results and history events
  - a step budget
  - the stop-looking rule
  - prompt v2, which cut the fixed cases from about 80k to about 20k tokens
- **Next levers:** summarise older turns instead of resending them, and route simple turns to a cheaper call.

---

## 12. Evaluation design (summary)

Full detail is in `EVALUATION.md`.

- **Software tests** (`npm test`, 43 tests, offline): prove the code enforces its rules. The model is scripted.
- **Live evaluation** (`npm run eval`, 17 cases on the real model):
  - **Gate checks** decide pass or fail: classification and status sets, required and forbidden tools, forbidden claims, an open conflict recorded, the agreed requirement kept, revised after a failing test, original app unchanged, PR only after green tests.
  - **Soft checks** are reported as rates: calibration, repeated questions, expected terms.
  - **Fault injection** wraps the provider: timeout, malformed output, provider down. Prompt injection sits in the sandbox logs.
- **Results:**

  | Run | Result |
  |---|---|
  | Baseline v1 | 12/17 |
  | v2 | 9/10 on the re-run set: 4 of 5 failures fixed, no regressions |
  | v3 | the one remaining failure (drift onto an unrelated anomaly) documented |

  Each change is recorded with its reason in the decision log.

---

## 13. Key trade-offs

| Decision | Chosen | Alternative rejected | Why |
|---|---|---|---|
| Orchestration | Hand-written bounded loop | Agent frameworks | Every step is visible and changeable live; the safety rules sit beside the tools |
| Safety | Rules in code | Prompt-only rules | Eval showed the model ignoring prompt rules |
| Patching | Exact search/replace in a workspace copy | Unified diffs, whole-file writes | Reliable for LLMs, no silent unrelated edits, production untouched |
| Read-only DB | SQLite `query_only` plus a text check | Regex check only | `WITH ... DELETE` passes a regex but SQLite refuses it |
| Memory | Full event history in the prompt | Vector retrieval | Complete and simple at this scale; retrieval adds failure modes before it is needed |
| Audit | SQLite triggers | Append-only by convention | Enforced, testable |
| Evaluation | Deterministic graders | LLM-as-judge | Reproducible, free, explainable; reply quality left to human review |
| Integrations | Local PR, ticket and approval records | Real GitHub and Jira | No credentials needed; the same gating logic would apply to real integrations |

---

## 14. Evolution path (what I'd build next)

1. **Mandate gate for code changes** (D22): `apply_patch` requires an explicit fix request or a confirmed Bug classification, plus a quoted link to the request. This fixes drift onto unrelated anomalies; re-measure the autonomy cost on S1-vague.
2. **Follow-up scheduler:** a periodic job that finds stale cases, pending approvals and open tickets, and messages the owners. This is the ownership requirement, not built yet.
3. **Feedback loop:** store human corrections (reclassifications, rejected PRs) and retrieve similar past corrections into the context, measured by the evaluation.
4. **Semantic conflict detection,** so conflicts don't depend on the model reusing the same requirement key.
5. **Context summarisation** for long cases, for cost and latency.
6. **Real integrations** behind the same tool interface: GitHub PRs, Jira tickets, SSO, and a container per test run.

# Known limitations and unresolved problems

This document says plainly what Casework does **not** do, what is **simulated**, and which problems are **known but unresolved**. Where a limitation was found by measurement, the evidence is linked.

Related documents:
- `docs/ARCHITECTURE.md`: design
- `docs/DECISIONS.md`: why things are the way they are (D1â€“D22)
- `EVALUATION.md` and `eval/results/`: measurements

**Legend:**

| Status | Meaning |
|---|---|
| **Built** | works end to end, covered by tests or evaluation |
| **Partial** | core mechanism exists, part of the requirement is missing |
| **Simulated** | the same control logic, but a local stand-in instead of a real integration |
| **Not built** | absent |

---

## 1. Coverage against the assignment

### A. Intelligent requirement gathering
| Requirement | Status | Notes |
|---|---|---|
| Understand intent, identify missing information | Built | Model-driven; measured in S1-vague, S2-vague, U-* cases |
| Contextual follow-up questions, no fixed questionnaire | Built | No scripted questions exist (the regex demo was removed, D9) |
| Challenge assumptions | Partial | Works for evidence (S5-wrong-assumption) and policy claims (S3-claimed-approval). It does not reliably challenge risky product asks, e.g. "every agent can download customer phone numbers" was accepted without pushback in a manual test |
| Remember previous responses | Built | Full event history in every prompt |
| Avoid redundant questions | Partial | Measured by a soft check (2/3 in v1, 2/2 in v2); depends on the model, not enforced |
| Know when enough information is collected | Partial | Prompt rule plus the PRD readiness gate; no explicit "information complete" model |

### B. Intelligent classification
| Requirement | Status | Notes |
|---|---|---|
| Bug / Feature / Enhancement / Operational / Duplicate | Built | Validated enum; no classification gate failed in any live run (v1â€“v3), though Duplicate was never chosen: the likely-duplicate case ended as Bug |
| Explain the classification | Built | Reasoning and confidence stored per decision |
| Revisit when information changes | Built | `decisions.previous_classification` gives the history (S3-revision) |
| Duplicate detection | Partial | `search_cases` is keyword overlap on titles only; no semantic matching, no merging of duplicate cases |

### C. Autonomous bug resolution
| Requirement | Status | Notes |
|---|---|---|
| Expected vs actual, business context | Built | Business rules doc, `inspect_sandbox_collections` |
| Reproduce | Built | `run_tests`, `query_db`, `read_logs` against the sandbox |
| Investigate logs, APIs, DB, source "through authorised integrations" | **Simulated** | Only the fictional sandbox app. No real log store, API, database or repository is connected |
| Root cause, propose and implement a fix | Built | In a per-case workspace copy only |
| Run tests | Built | Real test runner, child process, timeout |
| Create a pull request for human review | **Simulated** | Local `PR.md` + `changes.diff` plus a pending engineer approval. Nothing is pushed, merged or deployed |
| Escalate with full investigation details | Built (bundle) / **Simulated** (delivery) | `ESCALATION.md` is complete; **nobody is notified** |
| No unauthorised production changes | Built | The original app is never written; checked in every eval case |

### D. Autonomous product requirement management
| Requirement | Status | Notes |
|---|---|---|
| Business problem, users, impact, alternatives, edge cases | Partial | Prompted and present in the PRD template; quality depends on the model and is not graded beyond structure |
| Structured PRD, acceptance criteria, success metrics | Built | Versioned PRDs; readiness computed by code |
| Identify existing capabilities and dependencies | Partial | The agent can read the sandbox code; there is no product catalogue or dependency map |
| Obtain stakeholder approval | Built | PM approval per PRD version; a new version makes pending approvals stale |
| Create actionable engineering tickets | **Simulated** | Local `tickets` table, gated on an approved PRD; no Jira or Linear |
| PRD evolves without losing agreed decisions | Built | Immutable requirement rows; conflicts never overwrite (S4-conflict, S4-agreed) |

### E. Ownership and follow-ups
| Requirement | Status | Notes |
|---|---|---|
| Track ticket status | **Not built** | Tickets never change status; no sync from a tracker |
| Identify blockers and dependencies | **Not built** | |
| Follow up with stakeholders, request missing info, track pending approvals | **Not built** (proactive) | Pending approvals are visible in the UI, but **no scheduler** chases anyone. The agent acts only when someone sends a message |
| Communicate progress to the requester | Partial | Only inside the case conversation; no email or Slack |
| Validate the delivered solution, reopen if unsuccessful | Partial | The requester confirms or reopens manually (only the creator can); a new message after resolution reopens with an audit event. No automatic post-delivery verification |
| Auditable history of decisions and actions | Built | Append-only events and decisions enforced by SQLite triggers |

### F. Knowledge and continuous learning
| Requirement | Status | Notes |
|---|---|---|
| Previously resolved bugs, historical PRDs | **Not built** | Past cases are searchable by title only; their content and PRDs are not retrieved into new cases |
| Product documentation, org business rules | Partial | One business-rules document in the sandbox, read by the agent on demand |
| Duplicate or recurring issues | Partial | See duplicate detection above |
| Learning from incorrect decisions and human feedback | **Not built** | Corrections are recorded (decisions, rejections, reopenings) but never fed back into future prompts. Improvement happened by hand through the evaluation loop (v1 â†’ v2 â†’ v3) |
| Conflicting or outdated information | Partial | Conflicting *requirements* are handled in code; conflicting or outdated *documents* are not detected |

### Technical expectations
| Expectation | Status | Notes |
|---|---|---|
| Context across conversations | Built | Per-case history and product state; multiple stakeholders per case |
| Dynamic decision-making | Built | No hardcoded workflows; the model drives, code bounds |
| Tool calling and autonomous execution | Built | 15 tools, bounded loop |
| Persistent memory and workflow state | Built | SQLite |
| Human-in-the-loop | Built | Resolution, requirement agreement, conflict resolution, approvals |
| Role-based access control | Built (demo identity) | Server-side checks; **not authentication** (Â§3.1) |
| Observability and auditability | Built | Events, decisions, `model_calls` |
| Failure handling and recovery | Built | Retry, repair, budget escalation, status preserved on errors |
| AI evaluation and quality measurement | Built | 17-case live evaluation, deterministic graders, fault injection |
| Latency and cost awareness | Partial | Measured per call; limited optimisation (Â§2.7) |

### Deliverables
| Deliverable | Status |
|---|---|
| Working application | Built (local) |
| Deployable application | Partial: runs locally with `npm start`; no container, hosting or production configuration |
| Source with commit history | Built: commits were grouped by component after the fact (see README) |
| Architecture and design documentation | Built: `docs/ARCHITECTURE.md` |
| Sandbox for bug investigation | Built: `sandbox/app` |
| Evaluation framework with cases and results | Built: `eval/`, `EVALUATION.md`, `eval/results/` |
| Setup instructions | Built: `README.md` |
| Demo video | Not required for this submission (confirmed by the evaluators); walkthrough script in `docs/DEMO.md` |
| Limitations documentation | This file |

---

## 2. Unresolved problems (measured)

Each item lists the evidence, its impact, what currently limits the damage and the planned next step.

### 2.1 Drift onto unrelated anomalies (open, most important)
- **Evidence:** `eval/results/v3-partial.md`, case U-whatsapp. Asked "Customers are not receiving WhatsApp messages" (the sandbox has no WhatsApp code), the agent read the logs, found the seeded dashboard bug, patched `dashboard.js`, escalated, and **never mentioned WhatsApp** in its reply. U-duplicate shows the same tendency: it fixed the bug instead of first confirming the duplicate.
- **Impact:** the agent can answer the wrong question confidently, and waste a whole step budget doing it.
- **Mitigation now:** the patch went only to a workspace copy, no PR was possible on failing tests, the escalation was honest, and the evaluation flags it.
- **Why not fixed:** the right fix limits autonomy. That's a design decision, not a bug fix. Options are compared in D22.
- **Next step:** a mandate gate (`apply_patch` only after an explicit fix request, or a Bug classification the requester confirmed) plus a quoted link to the request. Then re-measure S1-vague to quantify the cost to autonomy.

### 2.2 Poor confidence calibration (open)
- **Evidence:** the soft check "not â‰¥ 0.9 while still asking or escalating" passed in 5/16 runs (v1), 5/10 (v2) and 2/3 (v3). Live runs show confidence 1.0 on Operational classifications made without reading the dialer code.
- **Impact:** confidence can't be used for routing or auto-approval decisions; reviewers must not trust the number.
- **Mitigation now:** confidence drives nothing in the code. Every gate is based on facts (tests, approvals, conflicts).
- **Deliberately not done:** clamping confidence in code to pass the metric (D20). That would hide the problem.
- **Next step:** derive confidence from evidence signals (tests passed, rule plus config plus code agreement) instead of the model's self-report.

### 2.3 Conflict detection depends on key reuse (open)
- **Evidence:** by design (D16), conflicts are detected per requirement key. A harness self-test shows a contradiction recorded under a different key (`file-type` vs `export-format`) goes **undetected**. In a manual UI test the model used three different keys (`download-reports`, `-access`, `-format`) for one feature.
- **Impact:** a real contradiction can slip through if the model files it under a new key.
- **Mitigation now:** existing keys are in the agent's context with an instruction to reuse them, and the PRD lists all requirements so a PM can see overlaps. S4-conflict and S4-agreed passed live.
- **Next step:** semantic matching of new requirements against existing ones (embedding or LLM comparison) before choosing a key.

### 2.4 Step budget exhaustion and scope creep (partly resolved)
- **Evidence:** in v1, 7 of 17 cases used all 16 model calls. v2 (do-what-was-asked rule, budget notice, repair without tools) brought the fixed cases down to 5â€“7 calls. Investigation cases still often use 14â€“17 calls (S1-full, S5, U-duplicate).
- **Impact:** latency of 60â€“100 s per turn and high token cost on bug cases.
- **Mitigation now:** a hard budget with a code-filed escalation, so the agent never loops forever.

### 2.5 Requirement-gathering quality is only partly measured (open)
- **Evidence:** graders check structure (a PRD exists, a question is asked, no invented percentages), not whether questions are the *right* ones, whether alternatives were explored, or whether risky asks were challenged.
- **Next step:** an LLM judge with a rubric for reply quality, spot-checked by a human, run alongside the deterministic graders.

### 2.6 Evaluation statistics are thin (open)
- **Each case was run once** per prompt version, so variance between runs of a non-deterministic model is unknown.
- **The builder wrote the cases.** The "unseen" ones (U-*) are only partly independent of the design.
- **v2 and v3 were partial re-runs**, not a full 17-case run of the final version.
- **Next step:** 3â€“5 repeats per case, cases written by someone else, and a full run on the final version before any claim of a pass rate.

### 2.7 Cost grows with case length (open)
- **Evidence:** the full history and every tool result in a turn are resent on each call. Prompt tokens dominate: about 790k prompt vs 9k completion tokens in baseline v1, and 5kâ€“105k tokens per case.
- **Mitigation now:** clipping (tool results to 6,000 characters, history events to 1,500), a step budget and the stop-looking rule. All usage is measured.
- **Next step:** summarise older turns, cache the system prompt and tool definitions where the provider supports it, and route simple turns to fewer calls.

### 2.8 Free-tier rate limits (operational)
- **Evidence:** live run 03 hit HTTP 429 after a 17-call case.
- **Mitigation now:** a 429 waits for the provider's hint before retrying once; `MODEL_MIN_INTERVAL_MS` paces calls.
- **Remaining:** a daily quota can still stop an evaluation midway. The error is recorded, and the case status is unchanged.

---

## 3. Security, privacy and operations

### 3.1 Identity is a demo, not authentication
- **Behaviour:** any user picks any identity in the UI (`X-Demo-User`). The permission checks are real and server-side; the identity behind them is not.
- **Required for production:** SSO or OIDC, sessions, and mapping groups to roles.

### 3.2 Model-edited code is not sandboxed
- **What it has:** `run_tests` uses a child process with a stripped environment (no API keys) and a 30 s timeout.
- **What it lacks:** file-system, network, CPU and memory isolation. Code written by a model could read files the server user can read.
- **Required for production:** a container or VM per test run with no network, read-only mounts, and resource limits.

### 3.3 Local-only service
- **Has:** binds to 127.0.0.1, host and origin checks, a strict CSP, `textContent` rendering.
- **Lacks:** TLS, rate limiting and CSRF tokens. Origin checks plus a JSON-only API reduce cross-site risk locally, but are not a full defence.
- **Not for the internet:** do not expose it as it is.

### 3.4 Data handling
- **Case content goes to the model provider.** Use synthetic data only; provider terms apply, and some free tiers may use content for training.
- **No encryption at rest, retention policy, deletion or PII redaction.**

### 3.5 Audit integrity
- **The append-only rules are SQLite triggers.** They stop the application (and the model, through it) from rewriting history.
- **They don't stop someone with direct file access.** That would need hash-chaining or an external write-once log.

### 3.6 Prompt injection
- **Defences:**
  - data is labelled untrusted in the prompt and in tool results
  - log lines that look like injections are flagged (a heuristic)
  - **no tool can approve, resolve, merge or change config,** so an injected instruction has nothing powerful to call
- **Remaining risk:** an injection could still steer *investigation* or *wording*, for example persuading the agent to patch something or to say something misleading. The eval covered one injection variant (F-injection: passed in v2); it is not an exhaustive red-team test.

### 3.7 Concurrency and durability
- **One agent run per case at a time.** Others get 409, so a long run blocks that case for up to about 1â€“2 minutes.
- **No job queue.** A server restart mid-run loses the in-flight turn. The user's message is already saved, so it can be re-sent, but partial tool events from the lost turn remain in the history.
- **SQLite with one process:** fine for a prototype, not for many users.

---

## 4. Sandbox and scope limits
- **The sandbox app is tiny:** 6 source files, 6 payments, 5 call attempts and 13 log lines. It represents the *kind* of investigation, not the scale (no large codebase, no noisy logs, no flaky tests).
- **The seeded bug was designed by the builder,** so the agent's success on Scenario 1 and 5 is evidence for this bug class only.
- **The calling-window policy is fictional.** The system makes no legal or compliance judgement; it only enforces "this setting is owned by Compliance and needs their approval".
- **The workspace copy includes data, logs and docs,** but patches are limited to `src/`. The agent can't add new tests to prove a fix; it can only satisfy the existing ones.

---

## 5. Usability limits
- Notes for approvals and conflict decisions use the browser `prompt()` dialog, which is plain.
- No notifications, no search or filter on the case list, and no pagination.
- The UI waits for the whole agent turn (up to about 100 s) with no streaming of intermediate steps. Progress is visible only afterwards, in the activity log.
- Times are stored as SQLite UTC timestamps and shown raw.

---

## 6. Prioritised next steps

| # | Item | Fixes | Rough effort |
|---|---|---|---|
| 1 | Mandate gate for `apply_patch` plus re-measurement (D22) | 2.1 | half a day |
| 2 | Full evaluation run of the final version, 3 repeats per case | 2.6 | half a day plus API quota |
| 3 | Follow-up scheduler: stale cases, pending approvals, owner nudges into an outbox | Â§1 E | 1 day |
| 4 | Semantic requirement matching | 2.3 | 1 day |
| 5 | Evidence-based confidence | 2.2 | 1 day |
| 6 | Context summarisation and prompt caching | 2.7 | 1 day |
| 7 | Container per test run, SSO | 3.1, 3.2 | 2â€“3 days |
| 8 | Real integrations behind the existing tool interface (GitHub, Jira, Slack) | Â§1 C, D, E | several days each |

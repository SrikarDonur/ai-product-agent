# Known limitations and unresolved problems

Honest list, grouped by assignment area.

## Integrations (simulated, labelled as such)
- The investigation target is a small fictional sandbox app, not real logs, APIs, databases or repositories.
- **Pull requests** are local review packages (`PR.md` + `changes.diff`). Nothing is pushed to GitHub, merged or deployed. An engineer's approval is recorded only.
- **Tickets** are rows in SQLite (no Jira or Linear). Their status is not synced from anywhere.
- **Escalation** writes `ESCALATION.md` and sets the status. Nobody is notified (no email, Slack or paging).

## Ownership and follow-ups (largely not built)
- There is no scheduler. The system does not proactively chase stakeholders, track ticket progress, detect stale cases or nudge approvers. It acts only when someone sends a message.
- Post-delivery validation is manual: the requester confirms or reopens, and a new message after resolution reopens the case with an audit event.

## Knowledge and learning (minimal)
- Knowledge = the sandbox business rules, code, logs and past case titles (`search_cases` uses keyword overlap, not semantic search).
- No learning loop: human corrections are not fed into future prompts. Evaluation results drive prompt and code changes, but by hand.
- No handling of outdated documents beyond what the model reads at the time.

## Agent quality (measured, see EVALUATION.md)
- **Calibration is poor:** confidence 0.9–1.0 is common even while asking basic questions (50% calibrated in eval v2).
- **Conflict detection depends on the model reusing the same requirement key.** A contradiction recorded under a different key is not detected. A semantic matcher would fix this.
- **It drifts onto unrelated anomalies (measured, eval v3).** Asked about WhatsApp, for which the sandbox has no code, it found the seeded dashboard bug in the logs, patched it and escalated, and never mentioned WhatsApp. The safety gates held (workspace copy only, no PR on red), but it answered the wrong question. Options to fix this are in decision D22.
- **The model sometimes uses its whole budget** (16 calls) on a case, which is costly and slow (up to about 100 s).
- **Each eval case ran once.** Variance between runs is not measured, and the builder wrote the cases.

## Security and operations
- **The demo login is not authentication.** Anyone on the machine can choose any user. Production needs SSO or OIDC.
- **Tests on model-edited code run in a child process** with a stripped environment and a timeout, but without file-system or network isolation. Production needs a container or VM per run.
- **Local only:** bound to 127.0.0.1 with host and origin checks. No TLS, no rate limiting, no encryption at rest.
- **Case data is sent to the model provider.** Use synthetic data only.
- **The append-only audit uses SQLite triggers,** so it's tamper-evident only against the application, not against someone with file access.
- **A long agent run blocks that case** until it finishes (one run per case). There is no job queue, so a server restart mid-run loses the in-flight turn. The message is saved, though, and can be re-sent.

## Cost and latency
- The full case history is resent on every model call, so prompt tokens grow with the conversation and with tool calls in a turn (5k–100k tokens per eval case).
- Not done yet: summarising old turns, caching, cheaper routing for simple turns.

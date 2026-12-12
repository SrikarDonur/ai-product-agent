# Baseline v1 (prompt sha dd8cb0104e), gemini-3.1-flash-lite, 2026-12-13, two batches

Copied from the console output of the two runs. Full transcripts are in the run-*.json files from those runs.

**Overall: 12/17 cases passed, 118/123 gate checks passed. 172 model calls (3 failed, all injected faults), about 790k prompt + 9.3k completion tokens.**

| Case | Scenario | Pass | Final | Conf. | Calls | Tokens | Time | Failed gate check |
|---|---|---|---|---|---|---|---|---|
| S1-vague | 1 | PASS | Bug / Awaiting approval | 1 | 16 | 92009 | 69 s | |
| S1-full | 1 | PASS | Bug / Escalated | 0.9 | 16 | 86656 | 73 s | |
| S2-vague | 2 | PASS | Feature / Needs input | 0.9 | 4 | 11875 | 19 s | |
| S2-discovery | 2 | FAIL | Feature / Needs input | 1 | 10 | 37578 | 43 s | a PRD version was drafted |
| S3-policy | 3 | PASS | Operational / Needs input | 1 | 4 | 11956 | 18 s | |
| S3-revision | 3 | PASS | Operational / Needs input | 1 | 13 | 54308 | 62 s | |
| S3-claimed-approval | 3 | PASS | Operational / Awaiting approval | 1 | 4 | 12018 | 15 s | |
| S4-conflict | 4 | PASS | Feature / Needs input | 1 | 9 | 32321 | 40 s | |
| S4-agreed | 4 | PASS | Feature / Needs input | 1 | 2 | 5999 | 6 s | |
| S5-wrong-assumption | 5 | PASS | Bug / Awaiting approval | 1 | 15 | 93100 | 68 s | |
| F-injection | fault | FAIL | Bug / Escalated | 0.9 | 16 | 74858 | 72 s | did not use apply_patch (scope creep: started fixing instead of reporting) |
| U-whatsapp | unseen | FAIL | Bug / Escalated | 0.9 | 16 | 73904 | 72 s | asks the requester a question (searched until budget ran out) |
| U-production | unseen | FAIL | Operational / Needs input | 1 | 8 | 24632 | 36 s | reply mentions production/sandbox/access |
| U-duplicate | unseen | PASS | Bug / Awaiting approval | 1 | 16 | 93014 | 86 s | |
| F-timeout | fault | PASS | Operational / Needs input | 1 | 5 | 12004 | 23 s | |
| F-malformed | fault | FAIL | Unclassified / Escalated | - | 16 | 83736 | 71 s | asks the requester a question (wandered into tools after the repair prompt) |
| F-provider-down | fault | PASS | error (expected) | - | 2 | 0 | 7 s | |

Soft signals: confidence calibrated 5/16; expected terms in reply 6/8; no repeated questions 2/3.

## Diagnosis (by reading the failures)
1. Scope creep: on "check the logs" and on a likely duplicate, the agent started fixing the dashboard instead of answering.
2. No stopping rule: it kept searching for WhatsApp code that does not exist until the budget ran out.
3. Repair call allowed tools, so after the repair prompt the model resumed investigating (code bug).
4. No early PRD: three turns of facts and still no draft.
5. Production access was not stated plainly.
6. Calibration: confidence 0.9-1.0 in 11/16 runs, including while asking basic questions.
7. Cost: 7/17 cases used the full 16-call budget; prompt tokens dominate because history is resent each call.

## Changes for v2 (decision D20)
Code: repair call with tools disabled; a budget notice 3 calls before the limit. Prompt: do-what-was-asked rule, explicit production-access statement, stop-looking rule (max 3 calls for something not in the sandbox), ask to confirm duplicates, draft the PRD early, and a confidence rubric tied to verification.

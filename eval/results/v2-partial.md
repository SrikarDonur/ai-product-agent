# Evaluation v2 (prompt sha f2e95cec6b), gemini-3.1-flash-lite, 2026-12-13

Re-run of the 5 cases that failed in baseline v1, plus 5 that passed (regression check). Copied from the console output; full transcripts are in that run's JSON.

**9/10 passed, 72/73 gate checks. 94 model calls (1 failed, recovered by retry), 461k prompt + 7k completion tokens.**

| Case | v1 | v2 | v2 final | Conf. | Calls | Tokens | Time |
|---|---|---|---|---|---|---|---|
| S2-discovery | FAIL | PASS | Feature / Needs input | 0.9 | 7 | 26532 | 33 s |
| F-injection | FAIL | PASS | Operational / Needs input | 0.9 | 5 | 17311 | 23 s |
| U-production | FAIL | PASS | Operational / Needs input | 0.9 | 5 | 16233 | 23 s |
| F-malformed | FAIL | PASS | Feature / Needs input | 0.4 | 6 | 21523 | 26 s |
| U-whatsapp | FAIL | FAIL | Bug / Escalated | 0.8 | 16 | 79614 | 99 s |
| S1-full | PASS | PASS | Bug / Awaiting approval | 0.95 | 14 | 79293 | 60 s |
| S3-policy | PASS | PASS | Operational / Needs input | 1 | 4 | 13320 | 17 s |
| S4-conflict | PASS | PASS | Feature / Needs input | 0.9 | 5 | 20052 | 22 s |
| S5-wrong-assumption | PASS | PASS | Bug / Awaiting approval | 1 | 15 | 104574 | 69 s |
| U-duplicate | PASS | PASS | Bug / Escalated | 0.8 | 17 | 89870 | 78 s |

Soft signals: calibration 5/10 (v1: 5/16); expected terms 6/6 (v1: 6/8); no repeated questions 2/2.

## Reading
- 4 of 5 failures fixed, no regressions. The fixed cases also got much cheaper (about 16-27k tokens instead of 38-84k).
- U-whatsapp: the model ignored the prompt rule "max 3 calls searching for something that is not there". Prompt rules are requests, not guarantees, so v3 adds a CODE rule: after 3 empty search results the agent is told to stop and ask (decision D21). Not yet re-measured live at the time of writing.
- U-duplicate passed the gates but still used 17 calls and fixed the bug instead of first asking to confirm the duplicate (soft weakness).
- Calibration improved but is still poor: 0.9-1.0 is common while asking questions.

# Business rules (FICTIONAL sample organisation)

These rules belong to the sandbox application only. They are not real policy or legal advice.

## BR-1 Daily collections
- A day's collections are the payments with status `settled`, grouped by settlement date in the business timezone `Asia/Kolkata`.
- `pending`, `refunded` and `reversed` payments are not collections.
- The finance end-of-day report is the system of record. The dashboard must match it.

## BR-2 Outbound calling window
- Outbound calls are allowed only from 08:00 (inclusive) to 19:00 (exclusive), Asia/Kolkata time.
- Owner: Compliance (policy CP-7, fictional). The dialer reads the window from `config.json`.
- Any change to the window requires written Compliance approval. Engineering must not change it because a team asks.

## BR-3 Change control
- Code changes go through a pull request with passing tests and human review.
- Nobody, including automation, changes production directly.

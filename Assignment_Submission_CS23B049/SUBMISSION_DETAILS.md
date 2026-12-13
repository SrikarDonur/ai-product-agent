# Assignment Submission: Autonomous AI Product & Engineering Agent

| Field | Details |
|---|---|
| Name | Srikar Vilas Donur |
| Roll Number | CS23B049 |
| GitHub Repository | https://github.com/SrikarDonur/ai-product-agent |
| CV | SrikarVilasDonur_CV (in this folder) |

## Project: Casework
An autonomous product and engineering agent. It takes ambiguous requests from business users, investigates a sandbox application with tools whose safety rules are enforced in code, classifies the request, and then either:
- fixes a bug in an isolated workspace, runs the tests and opens a reviewable PR, or escalates with full evidence, or
- runs product discovery, managing versioned requirements and PRDs with conflict detection and human approvals.

Every decision and action goes into an append-only audit trail. Quality is measured with a 17-case live evaluation, including fault injection.

## Where to start in the repository
- `README.md`: overview and quick start
- `docs/SETUP.md`: detailed setup and troubleshooting (no API key is included; use your own, or review offline)
- `docs/ARCHITECTURE.md`: architecture and design
- `EVALUATION.md` and `eval/results/`: evaluation method and real results
- `docs/LIMITATIONS.md`: known limitations and unresolved problems
- `docs/DECISIONS.md`: decision log (D1-D22)
- `docs/DEMO.md`: demo script

## Demo walkthrough
Captioned walkthrough video (4:22, no voice): `Casework_Demo_Walkthrough.mp4` in this folder. The agent's replies in it are scripted because the AI model could not be connected in the recording environment; every tool run, test result, gate, approval and role check shown is produced by the real application. A live demonstration with the real model is available on request.

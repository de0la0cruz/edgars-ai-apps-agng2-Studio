# AGNG Sector 10 v1.0.6 — A0 endpoint-rebind WRITE_FORWARD successor

Protocol: `AGNG-SECTOR10-COMPUTER-USE-CUSTODY/1.0.0`

Package state: `WORK_PACKAGE_CANDIDATE_NOT_SUBMITTED`

This is a narrow post-verdict scheduling package. It consumes the one A0
semantic verdict from the frozen v1.0.5 audit tuple and repairs only the
factual A0 endpoint/Agentastic binding drift from the old authenticated AEN
endpoint `60C5A837-E8D5-4414-B7EA-E85721EF841D` to the current authenticated
AEN endpoint `B0FD05BA-A5BF-4AEC-9A23-4FA13A513DB1`.

It does not repeat the v1.0.5 semantic package audit. PEACH, hashes, AEN
readback, and receipt quorum are transport or factual currentness evidence.

Read in this order:

1. `AGENTS_READ_FIRST.md`
2. `machine/prerequisite-binding.json`
3. `machine/a0-endpoint-rebind-contract.json`
4. `machine/aen-install-work-package.json`
5. `machine/installation-plan.json`
6. `docs/WRITE_FORWARD_BOUNDARY.md`
7. `scripts/verify-package.mjs`
8. `tests/work-package.test.mjs`

Before claim, fresh AEN state must prove:

- workflow `wf_29dcfa676fa54ae893786949bdd94e98` is the controlling
  v1.0.5 single-audit workflow;
- A0 task `task_4f52ade2f89346b3ae11cac47eb98df8` published exactly one
  terminal semantic verdict for audit-contract digest
  `37a4958f11847e253ec75ce909e02663f611d3261691bb60a715e03cd1ceb639`;
- the returned verdict identity and digest are frozen into task evidence; and
- current authenticated A0 AEN evidence names endpoint
  `agentastic://98C04EC8-C271-4A5E-8179-FCA33F789026/B0FD05BA-A5BF-4AEC-9A23-4FA13A513DB1/A0`.

The current Agentastic pane/terminal resource must be discovered factually at
execution time. This package does not infer that a URI component is a terminal
resource.

No task here authorizes W1-W7, installation, TCC, LaunchAgent mutation,
provider invocation, or external effects.


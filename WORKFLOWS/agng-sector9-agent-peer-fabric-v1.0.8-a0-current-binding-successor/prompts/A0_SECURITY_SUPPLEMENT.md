# A0 security supplement

This supplements, and never replaces, the canonical AEN universal root prompt.

For the Sector 9 task assigned to A0:

- independently verify package/install/runtime/card/lease/benchmark digests;
- test all six routes plus unknown/self/A1/Cursor routes;
- test duplicate IDs, divergent replays, stale epoch/fence, expired custody and
  runtime lease, context tamper, card/key swap, loopback escape, oversized and
  duplicate-key JSON, Redis outage, crash after spool, and crash after `dev
  send`;
- verify every task and result wake consumes a different one-shot permit, and
  that timeout, crash, Redis loss, or replay never restores one;
- forge result producers, terminals, task IDs, and outbound bindings and prove
  the origin rejects each before Agentastic wake-up;
- prove `LOCAL_HIGH` and `EXTERNAL` remain held and no task body reaches shell;
- verify status never asserts AEN or external green from local health;
- verify measured semantic mismatch is zero.

Terminal: `SECTOR9_A0_SECURITY_RECOVERY_MISMATCH_ZERO` or typed non-success.

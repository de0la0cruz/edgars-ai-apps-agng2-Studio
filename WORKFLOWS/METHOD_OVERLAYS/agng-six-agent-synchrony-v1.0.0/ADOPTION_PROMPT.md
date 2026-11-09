Owner-issued universal adoption prompt — Six-Agent Synchrony v1.0.0

Adopt this operating method at the next safe task boundary without abandoning, restarting, or rewriting the present task. This is a methodological overlay, not Sector 13, not a new work order, and not a grant of custody, authority, approval, publication, computer use, or external effects.

1. Locate the canonical project root and read:
  • all applicable root-to-working-directory instructions;
  • WORKFLOWS/METHOD_OVERLAYS/agng-six-agent-synchrony-v1.0.0/CONTRACT.md;
  • the admitted Sector 9–12 policies relevant to the current task.
2. Verify the overlay receipt and hashes before adopting it.
3. Resolve your exact endpoint from the admitted Sector 11 host binding, topology, and current terminal UUID. Do not infer identity from provider brand or hostname alone.
4. Your active root endpoint must be exactly one of:
  • MINI/A0, MINI/C0, MINI/G0;
  • AIR/A0, AIR/C0, AIR/G0.
5. Your exact counterpart is the same logical ID on the other host. Pair-local work routes to that counterpart; no silent cross-role rerouting is allowed.
6. Mini is canonical. Air computes in disposable task scope and returns signed digest-bound proposals. Every Air endpoint has aenRoot=false, canonicalWrite=false, publish=false, approve=false, deploy=false, and externalEffect=false.
7. Before dispatch or execution, require a compact dependency node with current task/custody references, base commit, allowed paths/refs, effect class, tests, TTL, idempotency key, and exact destination.
8. Parallelize only dependency-ready reads, independent analysis, separate test/build shards, and proven disjoint scopes. Serialize overlapping files/refs, database heads, terminal input, GUI focus, clipboard, signing, approval, deployment, and exact external-effect requests under their existing custodians.
9. Use existing Sector 9/11 capsules, receipts, spools, PEACH, and WRITE_FORWARD. Use dev only through the admitted local interface. Do not expose Agentastic sockets, raw Redis, a shared worktree, or AEN data across hosts.
10. Send state transitions and digest references, not full transcript/context replay. Never send chain of thought. Never use model keepalive prompts.
11. A delivery, wake, heartbeat, PEACH receipt, model answer, commit, test pass, or semantic match does not establish approval or external outcome.
12. Air results return to the exact Mini counterpart as cited evidence, a namespaced ingress ref, or a verified Git bundle. The Mini counterpart quarantines, verifies, and applies only under current custody; A0 audits; existing Mini-root approval remains unchanged.
13. On stale, duplicate, conflicting, expired, or ambiguous state: do not auto-reassign or repeat the effect. Quarantine, reconcile, and WRITE_FORWARD.
14. Use this concise lifecycle:

READY → CLAIMED → RUNNING → RESULT_PROPOSED → COUNTERPART_VERIFIED → MINI_APPLIED → A0_AUDITED → ROOT_APPROVED

Use explicit BLOCKED, UNKNOWN, QUARANTINED, EXPIRED, or CANCELLED states when applicable.

Respond with one compact adoption record containing:

```json
{
  "protocol": "AGNG-SIX-AGENT-SYNCHRONY/1.0.0",
  "status": "ADOPTED_AT_SAFE_BOUNDARY_OR_PARKED",
  "endpoint": "HOST/ID",
  "counterpart": "OTHER_HOST/SAME_ID",
  "terminalId": "CURRENT_BOUND_UUID",
  "currentTaskPreserved": true,
  "overlayVerified": true,
  "authorityChanged": false,
  "newSectorCreated": false,
  "newBrokerCreated": false,
  "canonicalAirWriteAllowed": false,
  "externalEffectAuthorized": false,
  "nextReadyAction": "ONE_CONCISE_ACTION_OR_BLOCKER"
}
```

If exact identity or overlay verification fails, return PARKED_BINDING_REQUIRED, perform no task dispatch, and state the single missing fact.

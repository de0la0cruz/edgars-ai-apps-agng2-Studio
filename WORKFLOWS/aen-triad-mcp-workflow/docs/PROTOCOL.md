# AEN Triad protocol

## 1. Architecture

```text
                         OWNER
           Agentastic owner pane / signed decisions
                           │
            ┌──────────────┴──────────────┐
            │ AEN local continuity ledger │
            │ hash chain + workflow state │
            └───────┬─────────┬───────────┘
                    │ MCP     │ MCP
               ┌────┘         └────┐
              C0  ───── MCP ─────  A0
                ╲                 ╱
                 ╲───── MCP ─────╱
                         G0
```

Each provider launches the same stdio server source with a different immutable `AEN_ROOT_ID`. Separate processes coordinate through one SQLite database using WAL and `BEGIN IMMEDIATE` transactions. The server exposes protocol tools and resources; it does not proxy model calls.

## 2. Root session preflight

At the start of a workflow, after restart/compaction, and before a mutation following a long pause:

1. Read `aen_status`.
2. If the bridge/tool is absent, report `BRIDGE_UNAVAILABLE`; do not simulate a ledger write.
3. If the root is not current, call `aen_attest` without a response.
4. Echo the exact challenge in a second `aen_attest` call with the identical concrete endpoint subject.
5. Re-read status and obey the current epoch/fence.

An endpoint subject should be stable and concrete, for example `agentastic://<app-instance>/<terminal-id>/<root-id>`. It must differ across roots.

## 3. Work graph and scheduling

A proposed work package is normalized, cycle-checked, and recorded as `DRAFT`. The owner approves the package before tasks become available. A workflow may contain multiple work orders; each work order advances through its own serial waves, so independent orders run concurrently. Cross-order task dependencies are permitted only when explicitly declared and the combined graph remains acyclic. The compact `work_order` + top-level `waves` form normalizes to a one-element `work_orders` array.

- Work-order allocation mode `AUTO_SAFE` permits autonomous claims only for `LOCAL_LOW` tasks.
- `OWNER_ONLY`, `LOCAL_HIGH`, and `EXTERNAL` tasks produce an owner request.
- Only the lowest incomplete wave in a work order is active.
- Within that wave, a task is `READY` when every declared dependency is `SUCCEEDED`.
- Ready tasks are ranked by remaining critical-path depth for display; rank does not manufacture a dependency.
- Parallel claims are allowed whenever scopes do not conflict.

Task lifecycle:

```text
PROPOSED → WAITING/READY → CUSTODY_OFFERED → CLAIMED → RUNNING
                                                     ├→ BLOCKED ↔ RUNNING
                                                     ├→ PAUSED  ↔ RUNNING
                                                     ├→ FAILED
                                                     └→ AWAITING_RECEIPTS → SUCCEEDED
```

`DEAD` is an explicit owner decision at workflow, lane, or task scope—not an inactivity heuristic. It revokes live custody at and beneath that boundary, remains visible in the append-only history, and cannot be reopened; follow-up work uses a successor workflow/task.

## 4. Custody ceremony

Each task declares one or more scopes:

```json
{ "resource": "fs:/absolute/project/src/auth", "mode": "WRITE" }
{ "resource": "service:supabase", "mode": "CONTROL" }
```

Rules:

- Resources are namespace-qualified and normalized.
- `READ` + `READ` may coexist.
- Any overlapping scope involving `WRITE`, `EXECUTE`, or `CONTROL` conflicts.
- Each offered token has a unique monotonic fence, current epoch, holder, task, resource, mode, issuance time, and expiry.
- Expiry removes authorization but does not release, fail, or reassign the task. The token remains a recovery conflict until an owner/recovery ceremony resolves it.
- The named root accepts every offered token with an immutable acceptance subject before the task becomes `CLAIMED`.
- Starting or updating the task requires accepted custody.
- Terminal receipt quorum consumes task tokens.

## 5. PEACH

PEACH is used as the established protocol name; this package does not invent an expansion.

Publication payloads are canonical JSON capsules. A useful task capsule contains:

```json
{
  "summary": "What changed or was learned",
  "inputs": ["admissible artifact IDs"],
  "decisions": ["decision and rationale summary"],
  "artifacts": [{ "uri": "file:///…", "sha256": "…" }],
  "validation": [{ "command": "npm test", "result": "pass" }],
  "blockers": [],
  "next_actions": []
}
```

Ceremony:

1. Custodial origin publishes canonical bytes and digest.
2. Recipient reads the immutable publication.
3. Recipient records `RECEIVED` with the digest.
4. Recipient returns the exact stored byte string to `aen_peach_verify`.
5. Server records pair-specific `VERIFIED_ACCEPTED` only if raw byte equality and digest both match.
6. Task succeeds when its declared one- or two-peer quorum is met.

Every receipt explicitly preserves:

```text
semanticOutcomeEstablished = false
custodyTransferred = false
```

## 6. Handshake ceremony

For each pair:

1. One endpoint proposes immutable current-epoch bytes.
2. The other endpoint ACKs the exact bytes with its endpoint subject.
3. Both endpoints record their own and peer subjects in separate readbacks.
4. The third root compares the pair readbacks, current root subjects, digest, epoch, and fence.
5. Only the third root can seal that pair.

No evidence object is reusable across pair keys.

## 7. Readiness and GREEN

Each root submits evidence for each of W5–W8; a different root validates the exact bytes.

- `W5_RECOVERY_RESTART`: root/server/ledger remain coherent after a controlled restart.
- `W6_CUSTODY_ACCEPTANCE`: offered token, acceptance subject, epoch, and fence read back consistently.
- `W7_LINEAGE_READBACK`: predecessor/successor and event-head lineage agree from the ledger.
- `W8_VALIDATOR_INDEPENDENCE`: validator is outside the pair/evidence origin and uses independent readback.

Triad `GREEN` is computed, never asserted. It requires all current roots, all pair seals, all 12 root/gate validations, and a valid event chain at audit time.

## 8. Owner surface

MCP roots can create owner requests; they cannot approve them. Approval/rejection, workflow/lane/task state changes, external gate changes, and anchor preparation exist only in the owner CLI/TUI. Owner authorizations are Ed25519 signed and verified before the scheduler consumes them.

TUI actions are armed and require a second `y` within ten seconds. Headless owner mutations are refused, as are owner mutations from a terminal carrying `AEN_ROOT_ID`.

## 9. Local ledger and future Cosmos anchoring

Every accepted state transition appends a ledger event containing:

- sequence and event ID;
- previous event hash;
- timestamp and actor;
- event/subject types;
- canonical payload digest; and
- event hash.

Update/delete triggers make the event table append-only. `aen_verify_ledger` recomputes every link.

`anchor prepare` creates an owner-signed outbox manifest. It does not sign a Cosmos transaction, broadcast, wait for inclusion, or mark finality. `chain_state.mode` remains `LOCAL_PROVISIONAL` until a separate, later, audited chain activation package establishes real live-chain evidence.

## 10. External gates

Each surface—AEN Cosmos, Supabase, Netlify, or another named surface—has seven gates:

1. `E1_TRIAD_CURRENT`
2. `E2_LINEAGE_INTACT`
3. `E3_VALIDATORS_INDEPENDENT`
4. `E4_OWNER_AUTHORIZED`
5. `E5_SECRETS_PREFLIGHTED`
6. `E6_TARGET_PREFLIGHTED`
7. `E7_ROLLBACK_REHEARSED`

This package exposes only a request tool. It has no external execution tool. A later surface-specific package must still enforce all gates immediately before execution.

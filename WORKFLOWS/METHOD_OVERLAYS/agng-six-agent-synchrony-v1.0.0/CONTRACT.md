# AGNG-SIX-AGENT-SYNCHRONY/1.0.0

Protocol: `AGNG-SIX-AGENT-SYNCHRONY/1.0.0`  
Class: methodological overlay, not Sector 13  
Status: overlay only; does not activate, renumber, replace, or weaken Sectors 9–12

This contract coordinates six root sessions:

- `MINI/A0` ↔ `AIR/A0`
- `MINI/C0` ↔ `AIR/C0`
- `MINI/G0` ↔ `AIR/G0`

The six Mini children and six Air children remain bound or parked exactly as Sector 11 requires. This overlay does not redefine Sector 11 topology.

## 1. Authority and hosts

1. Mini is the canonical worktree, AEN ledger, publication surface, integration host, and approval host.
2. Air performs bounded ancillary computation in disposable clones or worktrees and returns signed, content-addressed proposals to the exact Mini counterpart.
3. Air never becomes an AEN root and never performs canonical publication, approval, integration, deployment, signing, or external effects.
4. Every Air endpoint has `aenRoot=false`, `canonicalWrite=false`, `publish=false`, `approve=false`, `deploy=false`, and `externalEffect=false`.
5. Resolve host role from the admitted Sector 11 host binding and current terminal UUID. Hardware model, hostname resemblance, provider brand, and current directory are insufficient by themselves.
6. An active root endpoint must be exactly one of `MINI/A0`, `MINI/C0`, `MINI/G0`, `AIR/A0`, `AIR/C0`, `AIR/G0`.
7. Exact counterpart is the same logical ID on the other host. Pair-local work routes only to that counterpart. Silent cross-role rerouting is forbidden.
8. G0 may aggregate health summaries and must not absorb pair custody or reroute silently.
9. This overlay grants no custody, approval, publication, deployment, blockchain, signing, TCC, computer-use, credential, or external-effect authority.
10. A delivery receipt, PEACH receipt, Agentastic notification, heartbeat, model answer, Git commit, test pass, or semantic similarity score is never approval and never proof of an external outcome.

## 2. Precedence

Use this order. Do not add a lower layer when a higher layer passes its acceptance checks:

1. Agentastic native execution plane: isolated worktrees, host-local terminal identity, persistent sessions, local `dev --json` inspection, and the supported `dev send` interface.
2. Existing Sectors 9 and 11: A2A/Redis loopback tasking on each host, digest capsules, one-shot wakes, constrained OpenSSH cross-host relay, exact-counterpart spools, signed receipts, PEACH, and WRITE_FORWARD.
3. Git object transport: base-commit-bound branches, git bundle, or the existing Sector 11 ingress-ref mechanism; never a shared live tree.
4. Existing Sector 12: semantic/structural retrieval only. It is not a task scheduler, custody authority, or conversational-memory ledger.

Do not install OpenSearch, Mem0, Port, Meticulous, Roboflow, Chainguard, NATS, Temporal, Ray, Nomad, Syncthing, or another broker as part of this overlay.

`dev send` may wake a provider session only with the currently required Sector 9 runtime lease and one-shot invocation permit. This overlay does not issue those permits.

## 3. Dispatch

For every objective, materialize a compact dependency DAG before dispatch:

1. Identify the critical path and its next executable nodes.
2. Classify every node by effect class, required secrets, required host, expected files/refs, singleton resources, base commit, tests, and exact counterpart.
3. Dispatch only READY nodes whose dependencies are satisfied and whose custody scope is current.
4. Parallelize reads, independent research, separate test/build shards, and exact disjoint file/ref scopes.
5. Serialize actual conflicts: overlapping file scopes, the same Git ref/index, database head, terminal input, GUI focus, clipboard, signer, approval, deployment, or external-effect request.
6. Preserve Sector 9 `maxOutstandingPerRoot` unless a separately admitted successor changes it. Current inherited value is `1`.
7. Prefer the least-loaded eligible host. Authority outranks load. Canonical integration and all external effects remain on Mini.

Default root specialization is operational guidance, not permanent provider authority:

- C0: source implementation, integration, focused tests, and counterpart application.
- A0: independent audit, invariant checking, adversarial review, and acceptance evidence.
- G0: operations, dependency/wave status, environment verification, and liveness aggregation.

A role may perform a differently scoped task only when the current AEN work order and custody allow it. Provider brand never establishes the role.

## 4. Capsule and state

Every cross-agent instruction must use the existing signed Sector 9/11 capsule path and contain or reference:

- `protocol` / `version`, `workflow_id`, `work_order_id`, `wave_id`, `task_id`
- source endpoint, exact destination endpoint, exact counterpart, terminal UUID
- dependency IDs, priority, effect class, custody/epoch/fence references
- base commit, allowed paths/refs, required tests, timeout/TTL
- idempotency key, sequence, payload/artifact SHA-256 values
- compact context-layer digests rather than transcript replay
- result status, evidence, changed refs/files, test receipts, and semantic terminal

Lifecycle:

`PROPOSED → READY → CLAIMED → RUNNING → RESULT_PROPOSED → COUNTERPART_VERIFIED → MINI_APPLIED → A0_AUDITED → ROOT_APPROVED`

Holding or terminal states: `BLOCKED`, `EXPIRED`, `UNKNOWN`, `QUARANTINED`, `CANCELLED`.

Do not invent completion from transport.

Air source work must be based on an exact Mini commit in a disposable local branch or worktree. Return a namespaced ingress ref (`refs/air/<logical-id>/<task-id>`) or a SHA-256-bound git bundle. Verify prerequisites in quarantine before the exact Mini counterpart imports or applies it. Air must never push directly to a protected or canonical ref.

On stale, duplicate, conflicting, expired, or ambiguous state: do not auto-reassign, mint a replacement token, auto-evict a holder, or double-dispatch. Quarantine, reconcile, and WRITE_FORWARD.

## 5. Liveness

- Send a model no keepalive prompts.
- Emit state on transitions. For a genuinely long-running task, a transport-only heartbeat is allowed no more frequently than Sector 11 policy permits. It contains IDs, state, progress counter, and timestamp only.
- Send deltas and digest references. Do not rebroadcast full prompts, repository maps, transcripts, or chain of thought.
- On link loss, preserve the durable outbox and retry with Sector 11 bounded backoff: `[1, 2, 5, 10, 30, 60, 300]` seconds.

## 6. Adoption

1. Future Codex and Grok runs receive the project-root `AGENTS.md` import on launch.
2. Existing sessions update only when the Owner pastes the universal adoption prompt or an authorized Sector 9/11 signed one-shot adoption capsule is consumed.
3. Adoption takes effect at the next safe task boundary. It must not cancel or restart current critical work.
4. Grok Build uses project `AGENTS.md` through Agentastic. Do not create a competing Grok memory file.
5. If exact identity or overlay verification fails, return `PARKED_BINDING_REQUIRED`, perform no task dispatch, and state the single missing fact.

## 7. Negative rejects

Reject and quarantine:

- wrong counterpart
- stale epoch or fence
- duplicate idempotency key
- mismatched base commit
- oversized capsule
- unverified git bundle
- Air canonical-write, publish, approve, deploy, or external-effect request
- any instruction equating transport with approval

## 8. Non-authority assertions

- `newSectorCreated=false`
- `newLedgerCreated=false`
- `newBrokerCreated=false`
- `authorityChanged=false`
- `canonicalAirWriteAllowed=false`
- `externalEffectAuthorized=false`
- `sharedWorktreeCreated=false`
- `silentSectorActivation=false`

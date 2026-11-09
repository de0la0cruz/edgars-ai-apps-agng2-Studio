# Root-agnostic installation and operation waves

## Terminal distinction

`WATCHER_PACKAGE_VERIFIED` proves package bytes only. `WATCHER_PROCESS_RUNNING` proves a process only. `PEACH_TRANSPORT_ACCEPTED` proves a reference only. The sole active terminal is:

```text
PEACH_WATCHER_V1_1_ACTIVE_CURRENT_FLAT_INGRESS_REPAIRED
```

It requires a current handshake/custody gate, all routes targeting `incoming/`, a no-replay legacy baseline, both direct and compatibility canaries, a real root-agent execution bridge, actually loaded supervision, restart proof, current heartbeat, and independent audit.

## Wave 0 — Package and root discovery

Strictly verify the package and archive. Discover canonical root ID, active repository/worktree, local `.agng` control root, Node/toolchain, current root process/session, and existing inbox/outbox conventions. Inventory legacy PEACH artifacts without replaying them.

Output: `PEACH_WATCHER_PACKAGE_AND_ROOT_DISCOVERY_GREEN`.

## Wave 1 — Handshake/custody prerequisite

Locate exact current root-handshake subject, custody-allocation subject, local/counterparty endpoint readbacks, fence/epoch, and eligible independent-verifier attestation. Reject PEACH-only, candidate-only, stale, single-ended, self-verified, or narrative evidence.

If current: `ROOT_HANDSHAKE_CUSTODY_GATE_CURRENT`. If not: seal `DORMANT_AWAITING_CURRENT_HANDSHAKE_CUSTODY` and a referential evidence request; preserve automatic successor activation when the missing proof arrives.

## Wave 2 — Root-local namespace and trust roots

Create the directory contract under the root's actual `.agng` control directory. Require one owning UID/service identity, directories `0700`, files `0600` unless a stricter existing policy applies, no symlinks/special files, and a single watcher lock. Configure named allowlisted trust roots with immutable root IDs and absolute local paths; messages carry only relative paths.

Output: `ROOT_LOCAL_PEACH_NAMESPACE_GREEN`.

## Wave 3 — Referential transport

Install/test `emit-peach-reference.mjs` and the receiver drain. Publication uses create-once staged JSON, exact sidecar, and ready marker last. Receiver requires stable regular files, matching hashes, strict JSON/no duplicate keys, exact recipient/epoch/expiry, and no secret material.

Every peer route must end in `/incoming`. Stop the old watcher, briefly freeze flat publishers, and run the create-once baseline operation. The baseline binds every pre-existing top-level flat JSON digest as historical evidence with zero replay. Activate the integrated compatibility publisher only after that baseline. It may republish only a new exact current referential PEACH with a matching sidecar; it retains the source and never executes a non-PEACH flat artifact.

Output: `REFERENTIAL_PEACH_TRANSPORT_GREEN` with semantic effects zero.

## Wave 4 — Cursor, classification, and scheduler

Initialize the atomic cursor. Prove identical redelivery is a no-op/reaffirmation and a reused idempotency key with changed subject/scope/effect quarantines. Install the closed handler table and deterministic ready-frontier ranking. Dependencies, pair gate, executor, and the configured effect-class ceiling must be green before a work item is emitted. The ready item still requires root-agent semantic authority review before execution.

Output: `PEACH_DRAIN_AND_READY_FRONTIER_GREEN`.

## Wave 5 — Resident root-agent execution bridge

Bind the ready directory to the already authenticated resident root agent. The watcher never evaluates a message-supplied command. The agent claims one exact item, rereads current authority and package bytes, executes the cited workflow waves, writes its typed result, completes the claim, and emits a result reference.

Prove `claim != execute != complete` and reconcile a simulated crash after each boundary. Unknown outcome quarantines the work item and blocks overlap.

Output: `ROOT_AGENT_EXECUTION_BRIDGE_GREEN`.

## Wave 6 — Query, reply, wait, and status loop

Send a read-only query reference to another eligible root, receive transport acceptance and a separately typed reply, correlate it to the waiting work item, and reopen that ready frontier. Heartbeats and execution-slot states expire and never infer availability from silence.

Output: `PEACH_QUERY_REPLY_WAIT_RESUME_GREEN`.

## Wave 7 — Audit ledger backlog and chain adapter classification

For every transport/disposition/claim/result, create one public-only hash-chained backlog entry. Verify previous-digest continuity and recovery after a torn cursor write. Probe the actual AGNG transaction surface for a typed audit-anchor operation.

If unavailable, keep `PENDING_CHAIN_ANCHOR` honestly and issue an implementation requirement; do not fabricate a memo transaction. If available and the chain/current signer policy is green, test a non-broadcast fixture and seal the adapter digest. No chain effect is required for watcher activation.

Output: `PEACH_LEDGER_BACKLOG_GREEN` and `CHAIN_ANCHOR_ADAPTER_AVAILABLE|PENDING_IMPLEMENTATION`.

## Wave 8 — Adversarial and load tests

Test: hash mismatch, missing/early ready marker, partial sync, changed file after ready, duplicate key, duplicate message, semantic-key conflict, wrong root/epoch, expiry, unknown class, unauthorized effect, missing dependency, path traversal, absolute path, symlink, manifest/entrypoint mismatch, secret-like fields, two watcher processes, crash/restart, outbox redelivery, stale heartbeat, load-barrier deferral, flat-route rejection, historical-backlog no-replay, exact new flat PEACH publication, and new non-PEACH flat quarantine.

Verify safety/drain work remains responsive while heavy execution defers. Measure idle CPU and metadata I/O over a representative interval; no busy loop and no model process per poll.

Output: `PEACH_WATCHER_ADVERSARIAL_AND_RESOURCE_GREEN`.

## Wave 9 — Real non-TTY canary

Create a repository-controlled, no-effect canary workflow package. Another eligible root emits only a PEACH reference. The recipient watcher drains it, emits acceptance and ready item, the resident root agent claims and executes it, writes a typed result, and sends a result reference through outbox/inbox. The sender independently verifies the terminal.

TTY/chat may announce the test but must not carry the work-order body or trigger execution.

Output: `REFERENTIAL_CANARY_DUAL_END_GREEN`.

## Wave 10 — Service supervision and independent audit

Use an admitted per-user supervisor. On macOS, generate and actually load a LaunchAgent with exact absolute program arguments and no secrets; on Linux, generate and actually enable/start a user service. Verify ordinary restart, single-instance lock, service-context path access, current unexpired heartbeat, log rotation/size limits, and adaptive polling. A rendered definition or manually running Terminal process is not this terminal.

An eligible nonparty root or the locally admitted independent auditor recomputes package/config/proof/permissions/cursor/receipt/priority/canary/restart/ledger predicates under a distinct execution ID.

Output: `PEACH_WATCHER_V1_1_INDEPENDENT_AUDIT_GREEN`.

## Wave 11 — Activation and continuous drain

Seal `PEACH_WATCHER_V1_1_ACTIVE_CURRENT_FLAT_INGRESS_REPAIRED`. Start the ongoing loop:

```text
publish exact eligible post-baseline flat PEACHes into incoming
→ scan incoming ready markers
→ verify/classify/dedupe
→ priority-ready item or hold/quarantine
→ root-agent claim/execute/result
→ cursor/receipt/ledger
→ queries/replies
→ repeat with adaptive backoff
```

Any handshake/custody, config, trust-root, service, cursor, or canary drift freezes effectful workflow claims while transport/audit drain stays active. Recovery requires a successor receipt and independent re-audit.

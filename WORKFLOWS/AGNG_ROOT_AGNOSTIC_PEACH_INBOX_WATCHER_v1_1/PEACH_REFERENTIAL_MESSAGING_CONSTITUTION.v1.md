# PEACH referential messaging constitution v1.1

## 1. Prospective semantic name

For messages created under this protocol, PEACH means `PEACH_REFERENTIAL_INBOX_MESSAGE`: a small, typed, digest-bound reference from one root to another root's inbox. Old PEACH receipts remain immutable historical transport records and are not relabeled.

```text
PEACH acceptance != package authority
PEACH acceptance != workflow execution
PEACH acceptance != semantic success
PEACH acceptance != handshake or custody
PEACH acceptance effect count = 0
```

## 2. Canonical topology

```text
sender tree package@manifest-sha
        ↓
sender emits small envelope + sidecar + READY marker
        ↓
recipient .agng/inbox/<root>/incoming/
        ↓
recipient watcher: verify → classify → schedule or hold → receipt → cursor
        ↓
recipient resident root agent: claim → execute cited waves → result reference
        ↓
recipient outbox → sender inbox
```

Chat may repeat `recipient · messageId · path@sha`, but chat is a non-authoritative hint.

## 3. Directory contract

Each root owns only its local namespace:

```text
.agng/inbox/<root>/incoming/
.agng/inbox/<root>/receipts/
.agng/inbox/<root>/quarantine/
.agng/outbox/<root>/pending/
.agng/outbox/<root>/delivered/
.agng/state/<root>/peach-watcher/cursor.json
.agng/state/<root>/peach-watcher/ready/
.agng/state/<root>/peach-watcher/claimed/
.agng/state/<root>/peach-watcher/completed/
.agng/state/<root>/peach-watcher/heartbeat.json
.agng/ledger/backlog/<root>/
```

The sender's config contains an allowlisted absolute incoming-inbox route for each current counterparty. The emitter journals the exact envelope in the sender's outbox, publishes the counterparty inbox marker last, and then marks the sender journal delivered. An arbitrary destination path supplied at message-send time is forbidden.

Inbox source artifacts are not deleted. Drained means a durable disposition/cursor exists. This prevents re-execution without pretending that deleting files frees CPU.

## 4. Publication and partial-file safety

The sender writes into the recipient's canonical `.agng/inbox/<root>/incoming/.staging/` directory with create-once names. It publishes the JSON and `.sha256` sidecar into `incoming/`, then publishes a `.ready` marker last. Peer routes that terminate at the flat inbox are invalid. The receiver considers only ready markers in `incoming/`, requires all three regular non-symlink files, waits the configured stability window, and obtains two matching size/mtime/hash observations before parsing.

## 4A. Flat-inbox compatibility law

Before v1.1 activation, the root stops the old watcher, briefly freezes flat publishers, and seals an exact digest baseline of top-level `.json` files in `.agng/inbox/<root>/`. Baseline files are never automatically published, interpreted, or executed. The compatibility bridge shares the watcher process and cursor locality; it is not a second root agent.

After the baseline, an exact new referential PEACH with a matching sidecar may be atomically republished into `incoming/` with `.ready` last. The source remains untouched. Missing sidecar or unstable bytes remain pending. A baseline filename whose bytes change, a nonreferential class, wrong recipient/epoch, malformed JSON, sidecar mismatch, or secret-like material is quarantined with zero effects. The bridge never promotes a filename hit, receipt, audit, offer, or arbitrary work-order body merely because it appears in the flat directory.

This rule is mandatory for iCloud, Mobile Documents, network filesystems, and multi-temporary-directory transport. Native file notification is only a wake hint; the cursor scan is authoritative.

## 5. Referential subject law

The message contains no work-order body. It carries:

- source, recipient, epochs, correlation/causation IDs, semantic idempotency key;
- priority, deadline, estimated work class, dependencies;
- allowlisted trust-root ID;
- package-relative directory;
- package manifest relative path and SHA-256;
- entrypoint relative path and SHA-256;
- document/workflow class and requested terminal;
- authority reference/digest, effect class, scope digest, expiry;
- reply route and zero-secret attestation.

Absolute subject paths, `..`, backslashes, symlinks, special files, message-supplied shell commands, and unlisted trust roots quarantine the message.

## 6. Classification and handler table

| Class | Watcher disposition |
|---|---|
| `TRANSPORT_ONLY` | exact-byte acceptance and ledger event; no semantic outcome |
| `READ_ONLY_AUDIT_OR_QUERY` | ready item for root-agent review; no mutation authority |
| `AUTHORIZED_WORKFLOW_PACKAGE` | ready only after reference digest, pair gate, executor/effect-class routing, dependency, and fence checks; the root agent still performs semantic authority review |
| `RESULT_OR_REPLY_REFERENCE` | correlate with waiting item and reopen its ready frontier |
| `LEDGER_ANCHOR_REQUEST` | hold until an admitted chain anchor adapter and signer policy are current |
| unknown | quarantine; no best-effort interpretation |

G0/C0/A0/CUR0-authored echoes addressed elsewhere are index-only, not inbound work.

## 7. Idempotency and cursor law

`sourceRoot + messageId` identifies delivery. `semanticIdempotencyKey` identifies the requested semantic operation. Redelivery of identical bytes yields the same prior disposition reference. Reuse of one semantic key with a different subject, scope, authority, or effect class is `QUARANTINED_IDEMPOTENCY_CONFLICT`.

The cursor is an atomic snapshot containing message digest, semantic key, disposition, receipt digest, and last processed revision. Crash recovery first checks durable receipts and claimed/completed records, then advances the cursor. It never blindly repeats an unknown effect.

## 8. Ready-frontier priority

Only dependency-ready items are ranked. Rank is deterministic:

1. `P0_SAFETY_OR_UNKNOWN_RECONCILIATION`;
2. `P1_CRITICAL_PATH_TO_PUBLIC_LIVE`;
3. `P2_BLOCKING_PREDECESSOR_OR_REPLY`;
4. `P3_NORMAL_AUTHORIZED_WORKFLOW`;
5. `P4_MAINTENANCE`.

Within one rank: earliest deadline, then workflow-declared critical-path ordinal, issued time, then message ID. Arrival time is not the primary rule. A safety item may preempt go-live work. A heavy item may yield under the host-load barrier, but drain, safety reconciliation, and receipt work continue.

## 9. Claim, execution, and result law

The watcher does not execute arbitrary shell. It emits a `PEACH_READY_WORK_ITEM`. `READY_FOR_ROOT_AGENT` is a scheduling disposition, not a statement that arbitrary prose in the cited authority is valid. The authenticated resident root agent claims the item create-once, rereads the package/authority/currentness, applies its existing policy and custody law, and executes only the admitted portion of the cited workflow as its own series of work-order waves.

The agent writes a typed result document in its tree and emits a `PEACH_EXECUTION_RESULT_REFERENCE`. The sender independently verifies the result. `COMMITTED`, `NOT_COMMITTED`, and `UNKNOWN_QUARANTINED` remain distinct. A waiting item is resumed only by its exact correlated reply.

## 10. Inbox, outbox, heartbeat, and idle claims

Roots exchange replies through their own outbox transport into the recipient inbox. One root does not rewrite another root's run directory. A heartbeat proves only that the watcher recently ran. `IDLE`, `BUSY`, or `WAITING_FOR_REPLY` is a self-reported execution-slot state with expiry; silence does not prove availability, nonexecution, or failure.

## 11. Audit ledger and chain anchoring

Every disposition appends a create-once public metadata event with `previousEntrySha256`, event digest, message/subject/receipt digests, effect count, and anchor state. Full workflow bodies and secrets are never ledger data.

Before chain support: `PENDING_CHAIN_ANCHOR`. After a typed audit-anchor transaction is implemented, admitted, and authorized: batch unanchored entry digests into a Merkle/root or ordered aggregate, submit once with an idempotency key, and mark `ANCHORED_COMMITTED` only after transaction and application readback. Unknown broadcast freezes that anchor batch; no blind retry.

## 12. Resource law

The watcher uses a nonrecursive ready-marker scan, an in-memory known-name set, durable cursor, 15-second active cadence, idle exponential backoff up to 120 seconds, and jitter. Filesystem events may shorten latency but never replace scans. The watcher must not start an AI model per poll or rescan/parse the full historical inbox every tick.

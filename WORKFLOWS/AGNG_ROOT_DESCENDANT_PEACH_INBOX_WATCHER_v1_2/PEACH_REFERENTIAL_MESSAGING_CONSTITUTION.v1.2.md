# PEACH referential messaging constitution v1.2

## 1. Identity model

An accountable root is one of `A0`, `C0`, `CUR0`, or `G0`. An endpoint is a root or a registered descendant such as `A1`, `G3`, or `CUR1`. Every PEACH message names the concrete sender and recipient endpoint, each endpoint’s class, accountable root, and endpoint epoch.

Root identity and endpoint identity are never aliases inferred from filenames. A root endpoint has `endpointId == accountableRootId`; a child does not.

## 2. Custody inheritance

A current child delegation binds:

1. accountable root and root epoch;
2. immediate parent endpoint and child endpoint/epoch;
3. exact parent handshake/custody proof digest and fence;
4. inherited counterparty roots;
5. allowed workflow effect classes;
6. child inbox path;
7. expiry and create-once delegation ID;
8. `mayMintHandshakeOrCustody=false` and `mayExpandParentAuthority=false`.

The root’s current proof, registry, delegation receipt, and child config must agree. The effective child scope is their intersection. Any mismatch makes the child dormant.

## 3. Dynamic descendants

Known initial bindings are recorded in `templates/KNOWN_CHILD_ENDPOINT_BINDINGS.v1.json`. Future children are admitted through a topologically ordered, create-once root registry. Delegation depth is bounded. A descendant may name the root or a previously admitted descendant as its immediate parent, while accountability and custody always resolve to the root.

Revocation, root fence change, expiry, or proof replacement invalidates the inherited child route until a new exact delegation is sealed. A registry edit must be a successor revision; it is not a silent mutation.

## 4. Locality

Each endpoint observes only its own inbox and owns only its own cursor, ready queue, watcher lock, receipts, quarantine, and ledger backlog. A root watcher must not drain its children’s inboxes, and a child watcher must not drain its root’s inbox. There is no one global watcher acting as every party.

## 5. Publication

Canonical publication is three-file ready-last delivery to the concrete recipient’s `incoming/`:

1. `<message>.json`
2. `<message>.json.sha256`
3. `<message>.ready`, published last

Every configured peer route must end in that endpoint’s `incoming/`. A child route additionally binds the peer child delegation receipt. New referential messages placed in the endpoint’s legacy flat inbox are bridged to `incoming/`; pre-baseline history is never replayed.

## 6. Interpretation and authority

A PEACH envelope is a reference, not the work-order body and not authority by appearance. The watcher verifies the exact package, manifest, entrypoint, authority, and scope bytes under a configured trust root. Message-supplied commands are forbidden.

Transport acceptance never means semantic completion, custody transfer, gate state, or green. An effectful ready item is emitted only when endpoint routes, accountable-root handshake/custody, child delegation, authority, dependencies, expiry, and idempotency all pass.

## 7. Ordering and idempotency

Priority order is safety/unknown reconciliation, critical path to public live, blocking predecessor/reply, normal authorized workflow, then maintenance. Within a class, deadline, critical-path ordinal, issue time, and message ID produce a deterministic order.

Processed message digests and semantic idempotency keys are durable. Identical redelivery is a no-op receipt. Reuse of a key for different semantics is quarantined.

## 8. Results and replies

Results are references with typed terminal states. A receiving endpoint admits a result only through a configured peer endpoint route whose accountable root is connected by the current root proof. Child-produced results carry the child endpoint ID and cannot acquire the root’s identity.

## 9. Ledger backlog

Every disposition and admitted local execution event appends to an endpoint-local hash chain. Until a typed chain adapter is current, entries remain `PENDING_CHAIN_ANCHOR`. Memo or value-transfer fallback is forbidden.

## 10. Fail-closed terminal

An endpoint is green only when its own supervisor is loaded, heartbeat is current, current root proof passes, child delegation is current or not applicable, all routes target `incoming/`, restart/canary/adversarial tests pass, mismatches are zero, and historical replay/secret/external installation effects are zero.

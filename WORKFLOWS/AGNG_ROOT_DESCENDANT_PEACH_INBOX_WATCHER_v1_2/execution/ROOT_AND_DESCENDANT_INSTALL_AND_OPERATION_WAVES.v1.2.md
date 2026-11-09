# Root and descendant PEACH installation workflow

## Wave 0 — prove identity and custody source

For every endpoint, identify the concrete endpoint, class, epoch, accountable root, control root, and current root handshake/custody proof. For a child, also prove the exact parent chain, registry entry, delegation receipt, scope, fence, and expiry. Do not proceed active on a name-only binding.

Deliverable: immutable discovery record. Terminal: exact identity proved, or dormant.

## Wave 1 — register descendants

For `A1→A0`, `G3→G0`, and `CUR1→CUR0`, the accountable root creates one delegation receipt and one registry entry using the templates. Future children use a successor registry revision. Delegated effects must be a subset of parent-admitted effects. The receipt must state no new handshake/custody mint and no authority expansion.

Deliverable: registry and receipt sidecars. Terminal: `CURRENT_DELEGATED` under the parent fence.

## Wave 2 — baseline every endpoint’s flat inbox

Run the baseline command before the watcher. Hash exact preexisting filenames, sizes, mtimes, and digests. Mark them historical and nonreplayable.

Deliverable: `PEACH_FLAT_INBOX_BASELINE` and cursor revision zero.

## Wave 3 — create endpoint-local topology

Create one namespace per endpoint:

```text
.agng/inbox/<endpoint>/incoming
.agng/inbox/<endpoint>/receipts
.agng/inbox/<endpoint>/quarantine
.agng/outbox/<endpoint>/{pending,delivered}
.agng/state/<endpoint>/peach-watcher
.agng/ledger/backlog/<endpoint>
```

Configure every peer endpoint separately. A route contains endpoint class, accountable root, endpoint epoch, exact incoming path, and—when the peer is a child—the child delegation receipt path/digest.

## Wave 4 — repair publication

Enable direct ready-last publication to `incoming/`. Retain the new-only flat bridge for legacy producers. Test child-addressed flat ingress and root-addressed flat ingress independently.

## Wave 5 — install one supervisor per endpoint

Render the platform service for each endpoint config. Load it in the actual service context. Prove there is one live watcher lock for that endpoint and no global multi-endpoint drain.

## Wave 6 — root/child transport matrix

Run distinct canaries for root→root, root→child, child→root, child→child, and root→its own child. Include `CUR0→CUR1`. Verify concrete recipient endpoint, class, accountable root, epoch, and peer delegation. No canary may create semantic or external effects.

## Wave 7 — executor and scheduler

Test deterministic priority, claim exclusivity, typed completion, wait/reply/resume, result admission, idempotent redelivery, and endpoint-local ledger hash chaining. Verify that a child may execute only delegated workflow effects.

## Wave 8 — adversarial suite

Reject or quarantine: unregistered child, forged/dead delegation, wrong accountable root, wrong endpoint epoch, stale parent fence, child scope expansion, root/child class confusion, route outside `incoming/`, sidecar mismatch, semantic-key collision, historical replay, embedded body/command, secret-like material, and duplicate watcher.

## Wave 9 — restart and audit

Restart each service, verify current heartbeat and cursor continuity, then audit from an independent execution context. Mismatch count must be zero.

## Wave 10 — seal

Seal one installation receipt per endpoint. Active requires root proof current and child delegation current or not applicable. Otherwise seal the dormant state and blocker without inventing authority.

## Ongoing operation

Poll with idle backoff or filesystem events; bridge only new flat arrivals; verify/classify/queue; let the local endpoint agent claim; append receipts to the endpoint ledger backlog; anchor only through a future typed chain adapter. Rotate any child delegation whenever its parent proof/fence changes.

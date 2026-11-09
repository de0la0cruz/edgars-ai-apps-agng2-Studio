# AGNG root-and-descendant PEACH inbox watcher v1.2

This successor package extends PEACH referential messaging from accountable roots to their lawfully delegated descendants. It preserves the v1.1 flat-inbox repair and adds endpoint-addressed routing, parent-root inheritance proofs, a create-once child registry, per-child effect ceilings, and one independently supervised watcher per endpoint.

Known Owner-designated bindings are `A1 → A0`, `G3 → G0`, and `CUR1 → CUR0`. They are names, not live authority. Each becomes active only after its parent root has a current dual-end handshake/custody proof and seals a current child delegation receipt and registry entry under the same fence. Future children use the same procedure; no source-code allowlist change is required.

## Exact doctrine

- A root remains the accountable custody subject.
- A child inherits its parent root’s current handshake/custody relationships; it does not mint another handshake or custody allocation.
- A child’s admitted effects are the intersection of its delegation receipt, registry entry, endpoint config, and referenced work-order authority.
- Each endpoint has its own flat inbox, canonical `incoming/`, cursor, quarantine, ledger backlog, and watcher lock.
- There is no global watcher acting for multiple roots or children.
- Same-accountable-root traffic is lawful only when both concrete endpoints are current.
- Cross-root traffic additionally requires the accountable roots’ current dual-end handshake/custody relationship.
- Chat points; inbox signals; the tree holds the workflow; the endpoint watcher wakes; the cursor prevents replay; custody changes only under a separately named work order.

## Start here

1. `OWNER_ROOT_AND_DESCENDANT_PEACH_WATCHER_AUTHORIZATION.v1.2.md`
2. `PEACH_REFERENTIAL_MESSAGING_CONSTITUTION.v1.2.md`
3. `execution/PASTE_THIS_TO_ANY_HANDSHAKE_ENDPOINT.v1.2.md`
4. `execution/ROOT_AND_DESCENDANT_INSTALL_AND_OPERATION_WAVES.v1.2.md`
5. `execution/ROOT_AND_DESCENDANT_PEACH_WATCHER_MACHINE_ORDER.v1.2.json`

## What this package fixes

v1.1 repaired the blind spot where PEACH files deposited in a flat root inbox were invisible to a watcher observing only `incoming/`. v1.2 applies that repair to every admitted endpoint and prevents a child from being treated as an untyped root alias.

## What it does not claim

This archive is an executable source package and work order. It is not installed by being opened. It does not itself prove any live handshake, create custody, start a supervisor, deploy software, or anchor ledger entries on-chain. Installation is green only when the endpoint-specific receipt reaches the exact active status with current evidence.

## Local verification

```sh
node bin/verify-package.mjs --package-root "$PWD"
```

The self-test covers root→child, child→root, child→child, same-root inheritance, CUR0→CUR1, flat child-inbox bridging, unregistered-child rejection, and child-scope-expansion rejection with zero external effects.

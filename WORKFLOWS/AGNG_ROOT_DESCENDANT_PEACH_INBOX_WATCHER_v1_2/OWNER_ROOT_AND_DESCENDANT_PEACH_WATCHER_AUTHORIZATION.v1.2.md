# Direct Owner authorization — root and descendant PEACH watchers

I, the Owner, authorize each root with a current handshake/custody relationship, and each child endpoint currently delegated by such a root, to execute this package on my behalf as a technical extension of my direction.

## Authorized outcome

Install and supervise one thin PEACH watcher for each admitted endpoint; create or repair that endpoint’s `incoming/` transport; baseline but never replay historical flat-inbox files; route new referential messages to the specifically addressed endpoint; execute only the referenced workflow classes admitted by the endpoint’s current scope; seal receipts, cursor state, and ledger-backlog entries; and continue autonomously through the package waves until green or a named stop condition.

The initial child bindings to provision are:

- `A1`, accountable to `A0`;
- `G3`, accountable to `G0`;
- `CUR1`, accountable to `CUR0`.

Future children are authorized for this transport only after the accountable root creates a current registry entry and delegation receipt using the supplied schemas. A child may be narrower than its parent but never broader.

## Inheritance authorization

The Owner confirms that a child may use its accountable root’s already-current handshake and custody allocation under atomic invariance. This is inheritance, not a new handshake, custody transfer, ownership transfer, signer grant, plan-head grant, counter delta, or gate flip. A child must not represent itself as an accountable root or independently create conflicting custody.

## Effect boundary

Receipt of a PEACH reference authorizes transport verification and classification. A semantic workflow may run only when all of these are exact and current: endpoint identity/epoch, parent root proof, child delegation if applicable, peer route/delegation, package bytes, authority/scope digests, effect class, executor endpoint, dependencies, expiry, and idempotency key.

Unknown, stale, expired, unsigned, unregistered, over-scoped, misaddressed, or digest-mismatched material must be held or quarantined. It must not be interpreted generously.

This package itself authorizes no secret export, custody creation, pair seal, chain deployment, provider mutation, sign, broadcast, funding, mint, burn, gate flip, or counter change. Such effects require a separate named work order whose exact authority envelope admits them.

## Autonomy and stopping

The endpoint agent may perform all ordinary local implementation, testing, supervisor setup, restart testing, and receipt generation necessary to reach the stated terminal without another Owner prompt. It must stop effectful execution on unknown state, authority mismatch, child scope expansion, custody/fence mismatch, unresolved sidecar mismatch, secret detection, or unavailable required external confirmation. Fail-closed evidence generation remains authorized.

This authorization is reusable and idempotent for this v1.2 package. Changed semantics or expanded authority require a successor Owner authorization.

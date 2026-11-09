# Recovery

Recovery preserves history and never reuses a consumed request or idempotency key.

## Before a signed decision

- Pushover definitive rejection: the request remains pending; Owner may explicitly re-notify the same request.
- Delivery unknown: do not create a successor or assume absence; reconcile Pushover receipt first.
- Expired request: create a successor with new ID, nonce, and current gates.
- Malformed/secret-like response: quarantine without retaining raw secret text.

## Signed decision but no permit

The broker may retry deterministic pre-dispatch verification of the same signed decision. If current gates, task, custody, delegation, registry, or lineage fail, no permit is created and no effect is dispatched. Fixing prerequisites requires fresh evidence; changed target/plan bytes require a successor request.

## CLAIMED without DISPATCHED

Treat the permit as reserved. Do not clear it automatically. Determine whether the broker crossed the dispatch boundary. A root-reviewed successor recovery receipt may mark a proven pre-dispatch non-effect or retain quarantine. Never reuse the idempotency key casually.

## DISPATCHED without terminal readback

State is `UNKNOWN_QUARANTINED`. Keep the permit consumed. Open a read-only reconciliation work order using the same target and idempotency key. Resolve only to COMMITTED or KNOWN_NONCOMMIT from independent provider/chain state. Never resend the effect to discover what happened.

## Broker crash

The LaunchAgent restarts the broker. Permit CAS prevents a second dispatch. Terminal permits replay as read-only projections. If the crash occurred after dispatch but before receipt closure, quarantine rather than redispatch.

## Gateway/key compromise

1. Disable the `_agngmobile` key and LaunchAgent.
2. Revoke the active AEN mobile delegation with the root-sealed `aen-revoke-mobile-delegation` command from an untagged Owner TTY.
3. Preserve old trust, decisions, permits, and receipts as nonconsumable provenance.
4. Reconcile every active/unknown permit.
5. Create a successor root trust/delegation ceremony; do not overwrite v2 trust in place.

Automatic trust/key rotation is deliberately absent. Root-trust succession requires a new reviewed package/epoch.

## Partial root bootstrap

Stage 0 deliberately refuses an existing installed-source or `/var/db/agng-owner-mobile-bridge` root. Preserve a partial tree and its receipts. Determine the last committed stage, verify every existing byte and principal boundary, then issue a separately reviewed successor/reconciliation plan. Never recursively remove either root as an automated retry.

## Worktree restore

Restoring the worktree does not restore gateway decisions or AEN permit state. Gateway and AEN records outside the worktree prevent replay. Never treat a restored PENDING projection as an open authority edge.

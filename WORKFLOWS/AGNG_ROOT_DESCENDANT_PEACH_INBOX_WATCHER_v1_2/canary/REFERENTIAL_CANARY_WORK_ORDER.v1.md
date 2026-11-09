# Referential canary work order

This is a no-effect root-or-descendant endpoint-agent work order.

1. Reread the exact manifest, this entrypoint, and the Owner canary authority named by the claimed item. Verify all three digests still match the claim.
2. Verify the claim's root, epoch/fence, message digest, semantic idempotency key, correlation ID, and requested terminal.
3. Create one root-local public-only readback containing those identifiers, `externalEffectCount: 0`, `secretMaterialIncluded: false`, and terminal `REFERENTIAL_CANARY_TERMINAL_GREEN`.
4. Create a `PEACH_EXECUTION_RESULT_REFERENCE` with `COMMITTED_TERMINAL`, exact result/readback paths and digests, zero committed/unknown external effects, and `requestedTerminalReached: true`.
5. Complete the claim with `complete-ready-item.mjs`.
6. Send the result to the initiating root only as a new PEACH `RESULT_OR_REPLY_REFERENCE` envelope referring to the sealed result package. Do not put the work-order body or arbitrary commands in the reply.

No shell command from the message may be executed. The authenticated endpoint agent chooses the local tool invocation after verifying this work order and, if it is a child, its current delegation.

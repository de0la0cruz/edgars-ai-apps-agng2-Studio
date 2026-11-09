# PEACH post-deployment wave-dispatch contract v3

This contract governs autonomous dispatch among G0, C0, A0, and CUR0. A PEACH injection transports one exact work order and its digest. Delivery, acceptance, or awareness alone has `semanticOutcomeEstablished=false` and `custodyEffectCount=0`.

## Dispatch law

G0 owns one create-once run ID and hash-chained wave journal. Each wave order binds the package-manifest digest, predecessor-result digests, run ID, wave ID, expected prior receipt, executor, checker, expiry, effect boundary, and exact output schema. A receiver returns transport acceptance first, then a separately named execution receipt.

The checker recomputes the output from actual bytes and authoritative readbacks. `COMMITTED_GREEN` advances to the next wave automatically. `NOT_COMMITTED` preserves the prior green wave. `UNKNOWN` freezes affected signing and reserves the intent until authoritative reconciliation. No transport receipt, filename hit, narrative status, or self-attestation may substitute for the checker receipt.

## Role and independence law

- G0 is accountable for ordering, journal currentness, continuous monitoring, and terminal assembly.
- C0 is accountable for implementation and implementation receipts.
- A0 is the independent checker and must use a distinct execution ID and recompute public predicates without importing C0 verdict booleans.
- CUR0 integrates fail-closed signer-currentness and read-only application health; it does not receive custody by transport.

When one root is executor, that root cannot issue the independent checker receipt for the same wave. Shared-host/admin boundaries must be recorded and must not be described as independent physical fault domains.

## Effect law

Waves 0–8 have transaction, balance, mint, burn, address-change, and custody-transfer effect count zero. Wave 8 installs and operates monitoring/freeze services but does not create transaction authority. Wave 9 is non-broadcast compatibility testing with effect count zero.

Wave 10 is absent until a separate exact Owner true-multisig mode-selection record validates. Even then, plan validation is no effect. Any later state-changing migration order must enumerate exact transactions or exact successor-state bytes, budgets, expiry, rollback, and authoritative readback and may not inherit effect authority from this transport contract.

## Secret and hardware law

Only public addresses, public keys, signatures, digests, identifiers, counts, and pass/fail readbacks may enter PEACH. Seeds, mnemonics, private keys, recovery phrases, unlock material, passwords, decrypted bundles, and environment dumps are forbidden. Hardware dependency count is zero; hardware absence never creates a wait state.

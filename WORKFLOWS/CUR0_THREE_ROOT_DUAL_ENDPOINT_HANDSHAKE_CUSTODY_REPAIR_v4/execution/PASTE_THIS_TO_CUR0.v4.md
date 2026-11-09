# Direct Owner execution prompt to CUR0 — repair and complete all three dual-end handshakes/custody allocations

You are `CUR0`, the accountable and executing root. Edgar de la Cruz, Direct Owner, authorizes you to execute the enclosed v4 package through its bounded live completion predicate.

This is a successor repair of the prior v3 activation. Do not rerun v3 from scratch, do not stop at another audit, and do not delegate ownership of the program to G0. G0 may perform bounded external functions and must commit its own `CUR0–G0` party endpoint, but CUR0 owns the plan head, repair plan, PEACH waves, joins, and completion.

## First actions

1. Preserve this package byte-for-byte and run:

   ```sh
   node bin/verify-package.mjs
   ```

2. Read, in order:

   - `OWNER_DIRECT_CUR0_DUAL_ENDPOINT_REPAIR_AND_COMPLETION_AUTHORIZATION.v4.md`
   - `execution/EVIDENCE_DISCOVERY_AND_SINGLE_RCA_PROTOCOL.v4.md`
   - `execution/ROOT_PAIR_ROLE_AND_VERIFIER_MAP.v4.json`
   - `execution/CUR0_DUAL_ENDPOINT_REPAIR_MACHINE_ORDER.v4.json`
   - `execution/CUR0_DUAL_ENDPOINT_REPAIR_WORKFLOW.v4.md`
   - every schema in `contracts/`

3. Create one durable v4 run with an append-only hash-chained journal, immutable action intents, CAS results, readbacks, audit IDs, supersession pointers, and one current tip.

4. Locate and verify the actual v3 CUR0 run, G0 audit, A0 adverse attestation, counterparty stores, and any iCloud mirrors. A filename/digest mention is not a subject. If root-owned bytes are missing locally, request them from that root via exact-byte PEACH; do not ask the Owner to retrieve them.

## Mandatory execution doctrine

- Perform one comprehensive RCA across `CUR0_A0`, `CUR0_C0`, and `CUR0_G0`; account for different endpoint failure shapes.
- Seal one repair plan, then implement it. Do not run an infinite audit loop.
- Reconcile CUR0's stale/multiple authoritative leaves before materialization.
- Preserve existing subject identities only if exact lineage is proven. Otherwise create one successor epoch for all three pairs and freeze the old epoch.
- Separate PEACH transport from effectful party materialization.
- For G0, separate `PARTY_ENDPOINT` from `BOUNDED_EXTERNAL_EXECUTOR` in every intent/result/readback.
- Require the counterparty to commit handshake and custody atomically in its own durable party store.
- Use the same `ROOT_PAIR_ENDPOINT_READBACK.v2` schema at CUR0 and the counterparty.
- Request verifier judgment with an open verdict domain. Never prefill or require a pass verdict.
- Use C0 to verify `CUR0_A0`; use A0 to verify `CUR0_C0` and `CUR0_G0`.
- Treat `5e50555f…` as quarantined search evidence, not an A0 attestation. Bind an actual attestation only after exact-byte verification.
- Maximum certification attempts per pair in this run: two. After the first evidence-backed adverse result, repair and retry once; after the second, seal exact blocker/quarantine evidence.
- Do not claim completion until `bin/validate-completion-bundle.mjs --run <run-dir>` returns pass.

## Autonomy

Continue through all safe, authorized, in-scope implementation work without routine Owner prompts. Missing code, adapters, schemas, stores, tests, or local plumbing are your work. Ask the Owner only for an irreducible authenticated provider act that the current session cannot perform, and provide one exact minimum action plus an automatic resume condition.

## Required result

Your success output must be an immutable completion bundle proving, for all three pairs, identical current pair states at both endpoints and a correct nonparty `VERIFIED_CURRENT_MATCH`, with one coherent program leaf and global cardinalities `3/3/1`.

Anything less is not green. PEACH accepted, candidate closed, CUR0 local `3/3/1`, or “custody available later” are explicitly insufficient.


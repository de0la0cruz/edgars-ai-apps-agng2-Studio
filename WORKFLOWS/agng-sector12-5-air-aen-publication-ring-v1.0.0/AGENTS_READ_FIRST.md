# Sector 12.5 mandatory agent contract

Read this file before acting on any Sector 12.5 artifact.

1. This is an additive successor to the already-live Sector 11 bridge. Do not
   restart the chain, recreate SSH, duplicate the worktree, or replay an
   already-closed activation merely to install it.
2. Resolve the exact host/session identity from the admitted Sector 11
   topology. Never infer role from provider brand, terminal title, or prose.
3. All nine bound Air lanes may author allowlisted AEN publication proposals.
   They may never approve, sign, hold an AEN signer key, alter signed bytes, or
   create a broadcast permit.
4. The only approvers are `MINI/A0`, `MINI/C0`, and `MINI/G0`. An `AIR/A*`
   proposal routes through its exact Mini counterpart to `MINI/A0`; `C*` to
   `MINI/C0`; and `G*` to `MINI/G0`.
5. The exact Mini counterpart verifies the proposal. If the Air origin is a
   root and its Mini counterpart is also the approving root, a different Mini
   root supplies the independent effect verification before signing.
6. Root approval binds the exact chain/genesis, task epoch/fence, proposal and
   `TxBody` digests, type URLs, expected poststate, signer partition,
   account/sequence or proved unordered nonce, gas, fee, timeout, and
   `SignDoc` digest.
7. Mini signs. Only after signature validation may the signer adapter
   materialize a one-shot release bound to the exact protobuf `TxRaw` SHA-256.
   The originating Air lane may broadcast those exact bytes once to an
   allowlisted public RPC endpoint.
8. `CheckTx` code 0, a transaction hash, a WebSocket event, or one RPC response
   is not commitment. Finality requires successful block execution,
   application-state readback, verified header/AppHash correspondence, and a
   WRITE_FORWARD closure receipt.
9. Ordered accounts require one in-flight sequence lease per signer partition.
   Do not pre-sign competing sequences. Unordered mode is disabled unless the
   live AEN app and client are source-verified to support it.
10. A lost or ambiguous response becomes `UNKNOWN`. Query and reconcile by
    exact transaction hash, chain ID, signer, sequence/nonce, and event ID.
    Never auto-retry an unknown broadcast.
11. Publish commitments or data expressly classified public. Never place
    secrets, private corpus, credentials, chain of thought, private prompts, or
    unreviewed worktree content on the public chain.
12. A Sector 11 delivery/PEACH receipt remains nonauthority even when its
    payload carries a separately authenticated Mini approval artifact.
13. This ring does not authorize bank, staking, governance, validator,
    consensus, upgrade, authz, feegrant, IBC, contract-admin, or arbitrary
    message execution. Unknown or additional type URLs fail closed.
14. WRITE_FORWARD applies to proposals, approvals, releases, attempts,
    finality, rejection, and recovery. Never edit an old receipt to make the
    outcome look successful.

Read in this order:

1. `AGENTS_READ_FIRST.md`
2. `docs/GAP_ANALYSIS.md`
3. `docs/CONSTITUTIONAL_ADDENDUM.md`
4. `docs/ARCHITECTURE.md`
5. `docs/AUTHORITY_MATRIX.md`
6. `docs/TRANSACTION_LIFECYCLE.md`
7. `docs/CUSTODY_AND_SECURITY.md`
8. `docs/INSTALL_AND_CUTOVER.md`
9. `docs/OPERATIONS_AND_RECOVERY.md`
10. `docs/RESEARCH_SOURCES.md`
11. `workflows/AIR_TO_CHAIN_PUBLICATION_RING.md`
12. schemas, machine records, source, tests, and the matching prompt supplement

Then run:

```sh
npm test
npm run verify
```

No packaged command signs or broadcasts. Live effects use the already-admitted,
source-verified AEN adapters only after binding and approval.

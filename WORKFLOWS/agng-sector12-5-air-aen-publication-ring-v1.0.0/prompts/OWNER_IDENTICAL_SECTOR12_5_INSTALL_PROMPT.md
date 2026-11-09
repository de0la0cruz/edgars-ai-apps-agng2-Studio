# Identical Owner steering prompt — Sector 12.5 live Air-to-AEN publication ring

This is my Owner-issued instruction to install and adopt the narrow successor
package `AGNG-SECTOR12.5-AIR-AEN-PUBLICATION-RING/1.0.0` into the current live
project. The Sector 11 Mini↔Air bridge and SSH are already live, AEN is the one
public four-node Cosmos/CometBFT chain, and the current nine-lane topology is to
be consumed rather than recreated. Verify those facts; do not restart the
chain, replace genesis, rebuild SSH, duplicate the ledger, or abandon current
tasks.

Locate the accompanying exact archive
`AGNG_Sector12_5_Air_AEN_Publication_Ring_v1.0.0.zip` and, when present,
`AGNG_Sector12_5_Air_AEN_Publication_Ring_v1.0.0.SHA256SUMS.txt` in the current
directory, Desktop, Downloads, or the explicit path supplied with this prompt.
Use the exact filename; do not perform a broad home-directory content sweep.
Verify the outer checksum, extract to a project-local staging directory, verify
the internal manifest and tests there, and only then install append-only. If
the exact package is already installed, verify and consume it without creating
a duplicate copy.

Read the package in the order required by `AGENTS_READ_FIRST.md`, verify its
manifest and tests, and use WRITE_FORWARD. Install it append-only under the
canonical project `WORKFLOWS` directory. Do not modify historical Sector 9–12
artifacts in place. Add the packaged instruction snippet to the project's
applicable agent instructions and explicitly inject the current-session
adoption prompt into already-running sessions at their next safe boundaries.

Resolve identity from authenticated Sector 11 host/session/topology and current
AEN status, never from model brand. Apply current offices:

- C0 leads source/binary/message/query binding and signer-adapter integration.
- G0 leads live four-node/RPC/SSH operations, installation, queueing, broadcast,
  and recovery.
- A0 independently audits authority negatives, public-data boundaries,
  sequence/finality evidence, and activation.

This instruction ratifies the following standing publication policy after the
live binding and shadow tests are green:

1. All nine bound Air lanes may author allowlisted AEN publication proposals.
2. `MINI/A0`, `MINI/C0`, and `MINI/G0` are the only approvers, each for its A/C/G
   domain. The exact Mini counterpart verifies before root approval.
3. Air never approves, signs, holds a signer/root/Owner key, changes signed
   bytes, writes the Mini worktree or local AEN database, or sets `AEN_ROOT_ID`.
4. For exact allowlisted, non-value AEN publication/commitment messages, one
   Mini domain-root approval over the complete proposal and `SignDoc` may direct
   the Mini signer to sign and automatically issue one exact, expiring,
   single-initial-attempt Air broadcast permit. No second typed Owner or root
   approval is required between that exact signature and broadcast.
5. This standing policy does not authorize bank/token transfers, staking,
   distribution, governance, validator/consensus/evidence/slashing/mint,
   upgrades, authz, feegrant, group, IBC, contract administration/migration, new
   message type URLs, new keys, or any non-publication external effect. Those
   retain their prior exact Owner/AEN gates.
6. Publish content commitments or data explicitly classified public; do not put
   private corpus, source, prompts, credentials, secrets, embeddings, or chain
   of thought on the public chain by inference.
7. `CheckTx` or a transaction hash is not commitment. Finality requires
   committed code-0 execution, application-state readback, verified
   light-client header/AppHash evidence, and a WRITE_FORWARD closure.
8. Unknown broadcast outcomes quarantine and never auto-retry.

Execute in the shortest safe order:

1. Consume and verify current Sector 11 topology/activation, nine Mini/Air
   endpoint bindings, SSH health, current AEN chain admission, and predecessor
   digests. Do not replay green ceremonies.
2. Bind the live chain ID, genesis digest, pinned `aend` path/digest and actual
   SDK/CometBFT versions, four public RPC identities/failure domains, trusted
   light-client height/hash/witnesses, exact AEN publication type URLs/fields,
   poststate query/proof, public-data policy, fee/gas caps, signer partitions,
   and current accounts/sequences. Never print secrets.
3. Keep ordered sequence leases and WIP=1 per signer partition unless the live
   AEN source/runtime proves unordered transactions enabled. Prefer three
   domain partitions initially; add per-lane Mini-custodied partitions only if
   measured contention justifies them.
4. Run all nine lanes in shadow proposal/verification mode. Prove wrong role,
   wrong domain, stale fence, unknown type, oversized/private payload,
   conflicting sequence, expired permit, modified bytes, and replay fail closed.
5. Run one real idempotent non-value canary authored by `AIR/G0`, verified and
   approved through `MINI/G0`, with a distinct Mini-root verifier. Mini signs;
   `AIR/G0` broadcasts the exact released `TxRaw` once; Mini closes full finality
   and A0 audits.
6. If and only if that canary reaches `AEN_COSMOS_EVENT_FINAL` with zero unknown
   effects, publish the activation record and enable the same ring for the
   other eight Air lanes. Disseminate adoption through the already-live Sector
   11 exact-counterpart relay; do not send model keepalives.

Stop only on a typed factual blocker: mismatched chain/genesis/topology, missing
current AEN custody, unsupported/unverified binary, no exact publication type
or poststate query, signer-key boundary failure, stale light-client trust,
unresolved unknown effect, or failed canary. Preserve live predecessor services
and report the single next corrective action. Do not weaken a gate to force
green.

Return one consolidated receipt containing: package/manifest digests; installed
path; predecessor and topology digests; live chain/genesis/binary/version and
four-node binding digests; allowed type/policy digest; signer-partition map with
addresses but no secrets; shadow results; canary proposal/approval/release,
transaction hash, committed height/block hash/result, state/light-client/
AppHash proofs; nine adoption receipts; unresolved gates; and exactly one
terminal:

- `LIVE_AIR_PUBLICATION_RING`,
- `SECTOR12_5_INSTALLED_NOT_ACTIVATED`, or
- a precise `UNKNOWN`/`QUARANTINED`/blocking terminal.

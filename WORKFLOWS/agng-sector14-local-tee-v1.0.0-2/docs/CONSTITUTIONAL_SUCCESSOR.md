# Constitutional successor contract

Sector 14 is a WRITE_FORWARD successor to the hourly freshness portion of the
AEN protocol. It supersedes only the statements enumerated here. Every
unmentioned AEN, Sector 9–13, Mini/Air, PEACH, custody, owner-gate, public-chain,
and source/canon rule remains in force.

## 1. Defect being replaced

The predecessor `aen_attest` flow establishes freshness by issuing a nonce and
accepting an exact echo from the same endpoint subject within a configured
time-to-live. That proves endpoint continuity inside the local service, but it
does not prove possession of a hardware-protected key, measured executable or
configuration state, nonreplay across restored local storage, independent
verification, or finalized public continuity.

Sector 14 does not call that predecessor defective for its original scope. It
replaces it because the constitutional scope has expanded.

## 2. Exact supersession map

| Predecessor rule | Sector 14 successor |
|---|---|
| Root freshness is satisfied by `aen_attest` challenge/echo | After cutover, challenge/echo is diagnostic-only and cannot satisfy constitutional root freshness. A current Sector 14 slot is required. |
| Freshness is based on a wall-clock timestamp and TTL | Hourly cadence is based on absolute `mach_continuous_time` deadlines within a boot session, with explicit lateness and gap records. UTC is informational for cadence but narrowly security-relevant for finite Owner-grant expiry under a same-boot monotonic status lease. |
| A current endpoint subject is sufficient identity evidence | Three distinct endpoint/session/runner liveness records are digest-bound through root-labeled host-signed envelopes, current AEN epoch/fence, admitted measurements, boot session, sequence, and prior digest. These are not root-held signatures. |
| One local process accepts the response | Native coordination/signing, Docker PRECHECK and POSTCHECK, the G0-bound AEN admission adapter, and adoption/custody audit gates all participate. |
| Local current status is enough for GREEN inputs | Sector 14 exposes local hardware green and public-chain final green separately; full Sector 14 green requires both. |
| Restart simply requires a new challenge | Restart/reboot requires a typed transition linked to the last trusted finalized commitment. Missing intervals remain gaps. |

The legacy endpoint and events remain readable forever. Activation changes
their effect, not their history.

## 3. New constitutional invariants

1. **Singular host.** The production Secure Enclave key, native signer, and
   coordinator exist only on the bound canonical Mini.
2. **Persistent device-bound key.** One NIST P-256 key is created in the Secure
   Enclave and enrolled by public-key fingerprint. It is not recreated at boot,
   exported, copied to Air/Docker, or silently replaced.
3. **No false enclave claim.** The signing operation is hardware protected;
   agent application memory and host measurement production are not inside the
   Secure Enclave.
4. **Absolute cadence.** Each slot has one sequence and one absolute
   continuous-time deadline. A missed slot becomes red and is never backfilled.
5. **Root-specific hardware-bound liveness.** Every shared hourly slot produces
   three distinct SEP-signed logical envelopes for `MINI/A0`, `MINI/C0`, and
   `MINI/G0`. Each maintains its own sequence and predecessor while binding the
   same evidence manifest, policy, deadline, AEN epoch/fence, and finalized
   predecessor anchor. All use the same Mini SEP key and are not autonomous root
   approvals or independent root signatures.
6. **Deterministic standing policy.** The Owner may adopt one exact standing
   authorization for `AEN_ATTESTATION_COMMITMENT_V1`. It permits no other
   message or signer behavior.
7. **No hourly human click.** A slot satisfying the adopted policy may progress
   automatically. Exceptions, policy changes, key lifecycle changes, and
   expanded effects require fresh Owner ceremonies.
8. **Narrow signed schema; no false oracle-resistance claim.** The native helper
   accepts only the exact hourly protocol/purpose and root-request schema. The
   Cosmos signer accepts only the exact nonsecret aggregate after all three
   local records, verification, G0 registration, limits, and replay checks.
   However, the package supplies no caller-authenticated XPC enclave; same-user
   or authorized-service RCE may invoke an unattended directly callable helper.
   Signing-oracle resistance is an out-of-profile activation caveat, and an
   unadmitted signature can never become green.
9. **Independent verification.** Docker verifies but does not sign, write AEN,
   approve, reach the network, or become an authority database.
10. **Existing ledger.** Sector 14 appends to the current AEN event lineage. It
    creates no second canonical ledger.
11. **Public minimization.** Only an allowlisted projection is published. The
    full envelope and local paths stay on Mini.
12. **Finality is proven.** Broadcast, CheckTx, transaction hash, or an Air
    receipt alone never satisfies chain green.
13. **Computed status.** Green is a verifier result over current evidence, not
    a model statement or root label.
14. **Fail closed.** Unknown, contradictory, stale, late, or missing evidence
    cannot be coerced into a default.
15. **No activation bootstrap cycle.** The authenticated pre-live enforcement
    proof may authorize only the narrow G0 append needed for the live canary;
    it remains `ENFORCED_EFFECT_AUTHORIZED_NOT_YET_GREEN`. The final activation
    record is created only after the admitted triad and aggregate finality
    exist, and it cannot retroactively authorize its own evidence.
16. **Key-purpose separation.** Secure Enclave P-256 signs only hourly hardware
    envelopes. Exact-PEM Ed25519 authenticates Owner and AEN/G0 receipts. The
    Sector 12.5 validator has a separately bound P-256 identity. No algorithm,
    encoding, fingerprint, or purpose is interchangeable.
17. **Validation is not registration.** Final-activation record construction,
    measured read-only validation, and atomic G0 registration are distinct.
    Registration refreshes `FINAL_ACTIVATION` authorization and samples native
    time inside its `BEGIN_IMMEDIATE` transaction; the validation lease cannot
    be replayed.
18. **Current truth is recomputed.** The historical activation terminal does
    not cache current status. A measured G0 atomic latest-state read plus an
    independent native observation yields `CURRENT_LIVE_GREEN` or
    `CURRENT_LIVE_RED`.
19. **SQLite connection invariants.** Every production Sector 14 connection
    enables and reads back `PRAGMA foreign_keys=ON` and
    `PRAGMA recursive_triggers=ON` as integer `1`, journal mode `WAL` as string
    `wal`, synchronous `FULL` as integer `2`, and busy timeout `5000` as integer
    `5000`, while outside any transaction/savepoint and before statements are
    prepared. The exact seven-key marker is reverified before each
    constitutional transaction; mismatch is
    `SQLITE_CONNECTION_BOOTSTRAP_GUARD_FAILED`. Append-only tables reject `REPLACE`, `INSERT OR REPLACE`, and
    `ON CONFLICT ... DO UPDATE`; idempotent retries compare existing canonical
    bytes and digests rather than mutating an admitted row.
20. **Durable current red.** Current status evaluation atomically appends its
    exact decision against the latest snapshot. Expected expiry, revocation,
    lateness, or newer-failure conditions become reasoned
    `CURRENT_LIVE_RED` even when positive effect authority is absent;
    signature, binding, schema, or corruption failures still fail rather than
    being normalized into health red.
21. **Schedule is not current-state authority.** The durable G0 directive and
    its admission receipt establish one immutable cadence/predecessor floor.
    Only a fresh due-time exact-PEM G0 Ed25519 execution-binding receipt may
    supply current AEN/finality/authorization. Plan, slot, and commit bind both
    receipt digests and the full provenance-evidence digest; every signed
    provenance label must join the complete anchor-or-validated-finality
    artifact set and measured adapter/key identity. The atomic G0 commit
    rechecks latest extension and consumes the directive with its successor.
    Bootstrap-anchor finality is unavailable
    after the first eligible `SECTOR14_VALIDATED_FINALITY`, and malformed newer
    finality fails closed.

## 4. Hourly three-root ceremony

Before creating evidence, the coordinator validates the exact durable
directive and its `DURABLE_SLOT_DIRECTIVE_ADMITTED_CURRENT` receipt, waits for
the absolute deadline, and obtains a signed
`SLOT_EXECUTION_BINDING_AUTHENTICATED_CURRENT` receipt from
`bindPendingDirectiveForExecution({directiveDigest})`. That receipt joins
current AEN state, canonical latest trusted finality, exact
`SLOT_START/DURABLE_SLOT_DIRECTIVE` authorization, and the immutable directive.
The coordinator proves same-boot pre-call ≤ signed ≤ post-call ordering and an
inclusive 120-second freshness bound. It cannot accept a caller-supplied
current-state object or fall back to an adopted anchor after eligible Sector 14
finality exists.

The coordinator then creates one canonical shared evidence manifest from
three distinct, fresh endpoint/session/runner/liveness records obtained from
the bound Mini roots. The three root records share the `slot_id`,
evidence/policy digests, boot session, deadline, AEN epoch/fence/head, and latest
finalized predecessor-chain anchor. Each retains its own `root_id`, fresh
challenge, sequence, and previous-attestation digest.

For each of A0, C0, and G0:

1. Build the exact root-specific PRECHECK request.
2. Docker PRECHECK validates that request against the shared evidence manifest.
   Its receipt binds `evidence_manifest_digest`; the root's signed request binds
   both that digest and `verifier_receipt_digest`.
3. The coordinator validates the join and invokes the native signer for those
   exact canonical bytes. The root envelope becomes `SIGNED`.
4. Docker POSTCHECK recomputes the final root envelope, SEP signature, joins,
   and local state. Its envelope-bound receipt remains outside the signature it
   verifies.
5. G0 appends the exact root envelope plus PRECHECK and POSTCHECK digests to AEN.

Only after all three admissions are mutually consistent and
`LOCAL_HW_GREEN` may G0 form the nonsecret aggregate commitment. The aggregate
contains the three root commitment digests; it is not a fourth SEP-signed
envelope. No root record substitutes for another, and a valid SEP signature
does not turn red/degraded evidence green.

The envelopes authenticate host-produced claims about logical root bindings and
liveness. They do not prove that a model independently approved the slot or
behaved correctly. C0 leadership, A0 independent audit, G0 registration, Mini
root approval, and Owner adoption remain independently enforced at package
adoption/cutover and AEN/Cosmos custody gates—not invented inside an automated
hourly SEP call.

## 5. Standing publication authorization

The Owner-adopted standing authorization is constitutional only for the exact
type `AEN_ATTESTATION_COMMITMENT_V1`. Its digest binds:

- exact chain/module/message type URL;
- field allowlist, maximum byte length, and data-class prohibition;
- attestation, root-specific record, verifier, AEN-registration, and public-projection
  schema versions;
- Mini signer partition, chain ID, account, sequence/replay rules, timeout,
  gas, fee, expiry, and RPC allowlist;
- expected application-state query/readback;
- verified-header/AppHash finality method; and
- one-shot Sector 12.5 Air-broadcast constraints, if Air is used.

After all local gates pass, the existing Mini-only Cosmos signer may sign the
exact aggregate commitment without a new human click for that hour. This does
not authorize bank, staking, governance, validator, upgrade, authz, feegrant,
IBC, contract-administration, arbitrary data, or a new attestation version.

The activation grant and standing publication grant each have an explicit
finite, non-null UTC expiry and are independently revalidated before every
enforced slot and immediately before its G0 commit. Expiry, revocation, stale
status, or request mismatch withholds all new effects and final activation. It
does not renew itself or restore legacy nonce-echo authority.

## 6. Authority preserved

- C0 leads implementation, component binding, slot coordination, and recovery
  planning.
- A0 independently audits package adoption, cutover, verifier design, sampled/
  incident evidence, and the AEN/Cosmos custody result; its hourly root label is
  liveness evidence, not a fresh autonomous approval.
- G0 alone writes durable activation/runtime admission records.
- `MINI/A0`, `MINI/C0`, and `MINI/G0` remain the only roots able to approve
  their constitutional domains.
- The Owner alone adopts/supersedes the standing policy, enrolls or rotates the
  hardware identity, accepts cutover, and authorizes exceptional effects.
- Air may only perform the already-authorized exact-byte broadcast role in
  Sector 12.5. It never produces a Mini root-specific record, SEP signature, Cosmos
  transaction signature, or approval.

## 7. Adoption and rollback

Adoption is digest-exact. It records predecessor state, package manifest,
policy, host binding, public key, executables, launchd jobs, Docker image,
schemas/migration, current AEN head/epoch/fence, chain binding, root approvals,
Owner authorization, and canary evidence.

Before cutover, rollback removes only staged jobs/container/state and leaves the
predecessor active. After cutover, Sector 14 evidence is never deleted. An
emergency rollback disables automated effects, marks the sector red, preserves
all history, and requires a versioned recovery/successor decision. It must not
make legacy challenge/echo silently authoritative again.

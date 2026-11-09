# Installation and cutover

This is a live-successor installation. Consume current green evidence; do not
replay chain start, SSH setup, Sector 11 activation, or nine-lane sessions.

## P0 — package integrity

1. Copy this directory append-only under the existing `WORKFLOWS` root.
2. Verify the outer SHA-256 and `MANIFEST.sha256`.
3. Run `npm test && npm run verify` without installing dependencies.
4. Record predecessor package/topology digests.

Terminal: `SECTOR12_5_PACKAGE_VERIFIED_LIVE_SUCCESSOR_NOT_BOUND`.

## P1 — live fact binding, no writes to chain

G0 reads current status from all four public nodes and binds chain ID, genesis,
latest committed height/hash, RPC identity, operator/failure domain, and health.
C0 binds the exact `aend` path/digest/source versions, custom publication type
URLs, field constraints, simulation method, encoded `TxBody`/`SignDoc`/`TxRaw`
path, and poststate query/proof path. A0 establishes a current trusted light
header from independent evidence and verifies the Sector 11 topology contains
the same nine Mini and nine Air endpoints.

No secret values are emitted. Do not modify node configuration or restart the
four-node network.

Terminal: `SECTOR12_5_CHAIN_AND_TOPOLOGY_BOUND` only when
`agng-sector12-5 validate-binding` passes with `status=LIVE_CHAIN_BOUND`.

## P2 — standing publication policy

The Owner installation prompt ratifies only the allowlisted AEN publication
class. Mini roots adopt domain approval custody. Bind exact message type URLs,
field policy, payload/public-data classes, fee/gas caps, expiry, signer
partitions, and expected readback. Record this policy on AEN through the
existing canonical Mini path.

This standing policy removes a second typed Owner prompt per routine AEN
publication. It does not authorize other Cosmos message classes.

## P3 — shadow ring

All nine Air lanes may create proposals. Mini counterparts and roots validate
them, allocate synthetic/no-effect sequence leases, and build unsigned/simulated
artifacts. Nothing is signed or broadcast. Verify wrong-domain, stale-fence,
wrong-type, payload-over-cap, sequence-conflict, expired, and replay cases all
fail closed.

Terminal: `SECTOR12_5_SHADOW_RING_GREEN`.

## P4 — one real non-value canary

Use `AIR/G0` as operational author, `MINI/G0` as counterpart and approving root,
and a distinct Mini root as independent verifier. The canary must be an
allowlisted idempotent AEN publication/commitment with no bank transfer,
governance, validator, authz, feegrant, upgrade, or contract-admin effect.

Execute the complete path once: proposal, verification, root approval, Mini
signature, exact-byte Air broadcast, `CheckTx`, committed code-0 result,
application readback, light-client/header/AppHash proof, WRITE_FORWARD closure.

Terminal: `SECTOR12_5_AIR_G0_CANARY_FINAL`.

## P5 — nine-lane activation

After A0 verifies the canary and zero unresolved `UNKNOWN` effects, publish the
activation record listing the exact nine Air endpoints. Inject the adoption
supplement into already-running sessions at a safe boundary; future sessions
receive the installed instruction snippet.

Terminal: `LIVE_AIR_PUBLICATION_RING`.

## P6 — measured operation

Measure proposal-to-root, root-to-signed-release, broadcast-to-commit,
commit-to-proof, queue depth per signer partition, rejection rate, unknown rate,
fee/gas, and bytes. Scale signer partitions only from measured sequence
contention. Do not enable unordered transactions or add nine keys merely from a
theoretical speed claim.

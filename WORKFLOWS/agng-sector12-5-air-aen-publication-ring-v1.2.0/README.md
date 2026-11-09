# AGNG Sector 12.5 v1.2.0

Protocol: `AGNG-SECTOR12.5-AIR-AEN-PUBLICATION-RING/1.2.0`

This immutable candidate adds a bounded complete-light-client source successor
to the v1.1.0 offline native `ProductTransaction` package.

The Go implementation pins Go 1.25.0/toolchain 1.25.12, CometBFT v1.0.1, and
cometbft-db v1.0.1. It verifies from an Owner-accepted block hash with
`SequentialVerification()`, an exact 86,400-second trusting period, one
primary, and exactly two HTTPS witnesses. It separately validates both witness
target signatures and fingerprints. Its provider wrapper refuses evidence
broadcast, and its private store is namespaced by chain ID plus genesis digest.

The checked-in light-client policy is intentionally
`SOURCE_SUCCESSOR_CANDIDATE_NOT_BOUND` with `enabled=false`. Tests use only
deterministic synthetic validators and temporary stores. No live endpoint,
checkpoint, trusted-store state, key, transaction, validator, or process is
touched by package verification.

The older 1,209,600-second value remains only as the offline publication-ring
checkpoint-age constant. It is not the CometBFT trusting period.

`npm test` runs the Node contract suite and Go cryptographic/fail-closed
fixtures. `npm run verify` checks the frozen manifest, the byte-intact v1.1.0
predecessor, source locks, policy boundaries, and dependency pins.

Successful package verification means only
`SECTOR12_5_V1_2_COMPLETE_LIGHT_CLIENT_SOURCE_SUCCESSOR_CANDIDATE_NOT_BOUND`.
It is not W4 product inclusion, Gate 4 PASS, n8, GREEN, LIVE, or runtime binding.

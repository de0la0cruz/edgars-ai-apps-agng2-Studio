# AGNG Sector 12.5 v1.5.0

Protocol: `AGNG-SECTOR12.5-AIR-AEN-PUBLICATION-RING/1.5.0`

This immutable candidate preserves the byte-intact v1.4.0 paced-provider
package and adds durable trusted-store reuse plus a fail-closed cold sequential
gap preflight.

The Go implementation pins Go 1.25.0/toolchain 1.25.12, CometBFT v1.0.1, and
cometbft-db v1.0.1. It verifies from an Owner-accepted block hash with
`SequentialVerification()`, an exact 86,400-second trusting period, one
primary, and exactly two HTTPS witnesses. It separately validates both witness
target signatures and fingerprints. Its provider wrapper refuses evidence
broadcast, and its private store is namespaced by chain ID plus genesis digest.

Each gateway has its own transport that admits at most one in-flight request
and spaces request starts by at least 125 milliseconds (8 requests/second).
HTTP 429, 502, and 504 are retried under the fixed three-attempt budget with
125/250-millisecond backoff. Exhaustion is recorded with domain, height,
status, attempts, and exhaustion state, then exposed to CometBFT as its exact
non-evicting `provider.ErrNoResponse` sentinel while the package result still
fails closed with a typed error. Invalid light blocks and every cryptographic,
identity, expiry, topology, and agreement failure remain hard failures. The
transport never resets or renames the chain/genesis-namespaced trusted store.

The verifier no longer invokes CometBFT `Cleanup()`, whose implementation calls
`Prune(0)` and erases every trusted light block. The process still closes its
database handle. Before constructing any provider, it measures the persisted
trusted target/base height and computes a conservative request-and-pacing lower
bound for a cold sequential walk. A walk that cannot fit within the bounded
100–60,000 millisecond process budget fails with
`COLD_SEQUENTIAL_GAP_EXCEEDS_PROCESS_BUDGET`; increasing a timeout alone is not
treated as a fix. A persisted target is reused across later process runs.

The adapter uses exact executable/source/policy/predecessor digests, no shell or
PATH lookup, a random nonce and canonical input digest, strict one-result JSON,
and a module-private ephemeral capability. It rejects caller proof booleans,
symlinks, digest drift, expiry, malformed process output, and incomplete or
disagreeing witness evidence.

The checked-in light-client and adapter policies are intentionally unbound with
`enabled=false`. Tests use deterministic synthetic validators, isolated fake
processes, and temporary stores. No live endpoint, checkpoint, key,
transaction, validator, or installed process is touched by package
verification.

The older 1,209,600-second value remains only as the offline publication-ring
checkpoint-age constant. It is not the CometBFT trusting period.

`npm test` runs the Node adapter/contract suite and Go cryptographic/fail-closed
fixtures. `npm run verify` checks the frozen manifest, the byte-intact v1.4.0
predecessor, pinned executable and source locks, policy boundaries, and
dependency pins.

Successful package verification means only
`SECTOR12_5_V1_5_STORE_PERSISTENCE_COLD_GAP_PREFLIGHT_SUCCESSOR_CANDIDATE_NOT_BOUND`.
It is not W4 product inclusion, Gate 4 PASS, n8, GREEN, LIVE, or runtime binding.

# v1.5.0 architecture

The package keeps the v1.4.0 transaction, light-client, live-header, and paced
provider planes intact and inserts a persistent-store preflight before network
I/O:

1. canonical native `ProductTransaction` encoding;
2. pure offline transition simulation;
3. deterministic commitment readback expectation;
4. source-locked full-state witness hashing for later W4 inclusion work;
5. CometBFT sequential signed-header verification;
6. package-bound process execution and ephemeral verified-header capability.

Every configured gateway receives a separate transport with a one-request
in-flight semaphore and a 125-millisecond minimum start interval. HTTP 429,
502, and 504 are the only transient statuses. They use a fixed three-attempt
budget and 125/250-millisecond backoff. Structured diagnostics expose only the
domain, requested height, status, attempt count, and whether the budget was
exhausted; response bodies and credentials are never recorded.

On exhaustion the transport produces a typed error that unwraps to
`provider.ErrNoResponse`. The read-only wrapper returns that exact sentinel
because CometBFT v1.0.1 uses identity matching for its benign provider class.
The package-level verifier nevertheless fails closed if any provider exhausted
its budget. Malformed blocks, bad commits, wrong chain data, validator-set
mismatches, witness disagreement, expiry, and insufficient witnesses are never
softened.

The complete-light-client plane accepts no proof boolean. A later bound request
must cite an Owner-accepted checkpoint and a policy with exact chain/genesis
identity. The verifier initializes CometBFT from that height/hash, verifies each
intermediate header, and then requires two distinct witnesses to return valid
signed target headers whose height, block hash, AppHash, ValidatorsHash, and
NextValidatorsHash match the verified primary result.

The stock CometBFT HTTP provider can report evidence through a broadcast RPC.
Every provider is therefore wrapped: `ChainID` and `LightBlock` are delegated,
while `ReportEvidence` returns a typed local refusal. Confirmation for
destructive trusted-store reset always returns false.

The trusted light-block database lives under a private directory and a namespace
derived from SHA-256(chain ID, NUL, genesis SHA-256). A stored identity record
must match exactly; mismatch fails before database use.

Process exit closes the database handle without invoking CometBFT `Cleanup()`
or `Prune(0)`, so verified blocks remain available on the next run. Before
provider construction, the verifier reuses an already-trusted target or selects
the newest persisted base below it. It computes a conservative lower bound of
two primary HTTP requests per missing height at the bound 8-rps pace. If that
lower bound meets or exceeds the request's process budget, it returns
`COLD_SEQUENTIAL_GAP_EXCEEDS_PROCESS_BUDGET` without touching a provider.

The Node adapter rehashes its pinned Darwin executable, relevant source files,
complete v1.4 predecessor, and light-client policy. It invokes the executable
without a shell or PATH lookup, validates nonce/input-digest echoes and exact
result shape, and mints a capability held only in module-private memory.

The checked-in policies use placeholder HTTPS endpoints and a zero genesis
digest with `enabled=false`. They prove source shape only. A later Owner-bound
policy, checkpoint, endpoints, and execution are separate effects.

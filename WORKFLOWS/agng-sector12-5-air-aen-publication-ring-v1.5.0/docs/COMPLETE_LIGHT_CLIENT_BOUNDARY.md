# Complete light-client boundary

The term “complete light client” in this package means an executed CometBFT
sequential verification rooted in an Owner-accepted checkpoint, followed by
strict agreement from both configured witnesses.

It does not mean:

- three matching HTTP responses;
- a static genesis commit check;
- validator peers standing in for independent read witnesses;
- a caller field such as `cryptographicallyVerified: true`;
- a fixture receipt or package checksum;
- a ProductTransaction commitment inclusion proof.

The implementation separates four facts:

1. trusted checkpoint acceptance and freshness;
2. cryptographic header verification;
3. both-witness signed-header agreement;
4. later product commitment inclusion against the verified AppHash.

Facts 1–3 and their package-bound execution adapter are implemented here. Fact
4 still requires a lawful complete live state or deterministic inclusion proof.
All network providers are read-only wrappers; conflict evidence is retained as
a local error and is never broadcast. The static policy is unbound and cannot
be executed.

Transport pacing does not relax cryptographic verification. It prevents the
known 10-rps gateway limit from being treated as permanent provider corruption:
only 429/502/504 receive bounded retry, and exhaustion remains a typed,
fail-closed package result. Trusted-store reset stays denied.

Verified light blocks survive process exit. The package closes only the
database handle and does not call CometBFT `Cleanup()`/`Prune(0)`. Before network
provider construction, a persisted target is reused or a conservative cold-walk
lower bound is compared with the bounded process budget. An impossible cold walk
is `COLD_SEQUENTIAL_GAP_EXCEEDS_PROCESS_BUDGET`, not a timeout adjustment and not
a proof result.

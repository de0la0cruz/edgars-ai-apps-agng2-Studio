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

Only facts 1–3 are implemented here. Fact 4 remains W4. All network providers
are read-only wrappers; conflict evidence is retained as a local error and is
never broadcast. The static policy is unbound and cannot be executed.

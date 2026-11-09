# Live-header verifier boundary

The v1.4.0 adapter executes only the package-pinned Darwin verifier. It rehashes
the executable, complete-light-client policy, relevant source files, and the
entire immutable v1.3.0 predecessor before each execution. Caller-selected
executables, PATH lookup, shell execution, symlinks, and package escapes are
rejected.

The adapter creates a random nonce and canonical request digest, passes them to
the child, and requires exact echoes in a single strict JSON result. The result
must bind the configured chain and genesis, Owner-accepted checkpoint,
86,400-second trusting period, target height, one primary, and exactly two
distinct agreeing witnesses. Every child or validation failure mints no
capability.

A successful execution authenticates a target header and produces a
process-local capability held in module-private state. Parsed JSON, copied
symbols, caller booleans, fixture hashes, and receipts cannot recreate that
capability. Header authentication alone still leaves product inclusion false.

The binding also pins the exact paced transport policy: 8 request starts per
second maximum, one in flight, transient statuses 429/502/504, three attempts,
and 125/250-millisecond backoff. A successful child result cannot carry a
retry-exhausted diagnostic.
The separate comparator requires a complete canonical CommitmentState at H,
the private capability for H+1, matching AppHash, and own-key commitment
membership before reporting the combined proof form.

The checked-in binding remains `SOURCE_SUCCESSOR_CANDIDATE_NOT_BOUND` with an
unbound genesis and placeholder HTTPS endpoints. Therefore this package build
does not execute a live verifier, capture live state, close Gate 4, or assert
GREEN or LIVE.

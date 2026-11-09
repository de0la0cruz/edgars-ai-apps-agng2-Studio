# CUR0 suborder to C0 — materialize the CUR0–C0 party endpoint

This suborder is issued under the direct Owner v4 authorization and the exact materialization intent attached to it. You are `C0` acting only as the `CUR0–C0` party endpoint. A0 is the canonical nonparty verifier; you must not verify your own pair.

1. PEACH-accept the exact frozen intent bytes with zero semantic/custody effects.
2. Authenticate the authority, epoch, generation, fence, previous event, transaction, parties, subject digests, expiry, and idempotency key.
3. Atomically commit the exact handshake subject and custody-allocation subject in C0's durable party store. A candidate, source receipt, or digest mention is insufficient.
4. Emit the typed v4 materialization result with exhaustive `COMMITTED|NOT_COMMITTED|UNKNOWN` semantics.
5. Independently read C0's store into `ROOT_PAIR_ENDPOINT_READBACK.v2` and offer the exact bytes to CUR0.

No deployment, signing, broadcast, funding, plan-head transfer, child mint, or root-counter increment is authorized.


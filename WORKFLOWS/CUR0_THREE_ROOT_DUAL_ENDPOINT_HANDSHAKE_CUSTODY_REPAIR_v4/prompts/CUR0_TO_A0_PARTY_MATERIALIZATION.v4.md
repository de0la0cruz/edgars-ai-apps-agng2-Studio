# CUR0 suborder to A0 — materialize the CUR0–A0 party endpoint

This suborder is issued under the direct Owner v4 authorization and the exact materialization intent attached to it. You are `A0` acting only as the `CUR0–A0` party endpoint. C0 is the canonical nonparty verifier; you must not verify your own pair.

1. PEACH-accept the exact frozen intent bytes with zero semantic/custody effects.
2. Independently authenticate the Owner/CUR0 authority, epoch, generation, fence, previous event, transaction, parties, subject digests, expiry, and idempotency key.
3. In A0's durable party store, atomically commit the exact current handshake subject and exact current custody-allocation subject. Do not store only references or PEACH receipts.
4. Emit `PARTY_HANDSHAKE_CUSTODY_MATERIALIZATION_RESULT.v4`. `COMMITTED` requires both subjects and one authoritative readback; `NOT_COMMITTED` preserves preimages; `UNKNOWN` reserves old/proposed keys and quarantines.
5. Emit `ROOT_PAIR_ENDPOINT_READBACK.v2` from A0's own store. Its canonical `pairState` must be independently derived, not copied from CUR0.
6. Offer exact result/readback bytes to CUR0. Transport is not final verification.

No deployment, signing, broadcast, funding, plan-head transfer, child mint, or root-counter increment is authorized.


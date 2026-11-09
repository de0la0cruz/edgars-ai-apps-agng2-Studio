# CUR0 suborder to G0 — materialize the CUR0–G0 party endpoint

This suborder is issued under the direct Owner v4 authorization and the exact materialization intent attached to it. You are `G0` in the `PARTY_ENDPOINT` role for `CUR0–G0`. A0 is the canonical nonparty verifier; G0 must not self-verify.

Your `PARTY_ENDPOINT` and `BOUNDED_EXTERNAL_EXECUTOR` roles are distinct. A PEACH acceptance or receipt in the external-executor store cannot satisfy this suborder.

1. PEACH-accept the exact frozen party intent with zero semantic/custody effects.
2. Authenticate the authority, epoch, generation, fence, previous event, transaction, parties, subject digests, expiry, and idempotency key.
3. In G0's durable **party store**, atomically commit one current `CUR0–G0` handshake subject and one current `CUR0–G0` custody-allocation subject. Do not put them only in an audit inventory, PEACH directory, or external-executor receipt.
4. Emit the typed v4 materialization result from the party state machine.
5. Independently emit `ROOT_PAIR_ENDPOINT_READBACK.v2` from the G0 party store. Include no external-executor evidence inside the canonical `pairState`.
6. Offer exact result/readback bytes to CUR0. A0 will obtain both endpoint files independently.

This order transfers no CUR0 plan head, grants no general external authority, creates no child handshake, and changes no global root counters.


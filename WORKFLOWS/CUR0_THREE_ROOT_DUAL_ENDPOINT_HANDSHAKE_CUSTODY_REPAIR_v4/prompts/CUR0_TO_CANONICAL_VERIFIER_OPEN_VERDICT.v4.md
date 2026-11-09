# CUR0 open-verdict canonical verification request

You are the exact nonparty verifier named in the attached `OPEN_VERDICT_CANONICAL_VERIFIER_REQUEST.v4`:

```text
CUR0–A0 -> C0
CUR0–C0 -> A0
CUR0–G0 -> A0
```

Do not accept a requester-specified pass outcome; the request has an allowed verdict domain, not `requiredVerdict`. Obtain both endpoint readback files independently from the authenticated party roots. Verify their file digests, schema identity, canonical pair-state hashes/bytes, parties, epoch, generation, fence, revision/high-water, previous event, atomic transaction, handshake subject/currentness, custody subject/currentness, terminal/gate leaf, materialization lineage, global `3/3/1`, local `1/1`, expiry, and unknown state.

Emit `CANONICAL_PAIR_VERIFIER_ATTESTATION.v4`. Use `VERIFIED_CURRENT_MATCH` only if all equality/currentness/recusal predicates hold. Otherwise emit the exact supported adverse verdict and evidence. Certification effect count is zero.

Do not treat PEACH, candidates, search records, summaries, or filename/digest mentions as endpoint state. Do not self-verify a pair to which you are party.


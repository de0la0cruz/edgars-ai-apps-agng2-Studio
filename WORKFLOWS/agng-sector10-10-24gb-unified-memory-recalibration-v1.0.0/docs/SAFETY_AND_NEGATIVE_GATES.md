# Safety and Negative Gates

S10.10 cannot go green if any negative test below fails.

## Host truth

- Reject Linux, a VM/container report, non-arm64, non-M4, or any `hw.memsize` other than `25769803776`.
- Reject a profile inferred only from an About dialog, user statement, model name, or free-memory sample.
- Keep host identity, boot identity, probe time, command success, and exact bytes in the receipt.

## Mutation boundaries

- Reject in-place edits to historical packages or receipts.
- Reject any write to source, mirror, exchange, canon, `GENERATIONS`, graph/vector data, Delta data, public chain, or external portal during calibration.
- Reject a successor without exact predecessor and successor digests.
- Reject an active-pointer transition before independent verification and the adopted approval ceremony.

## Resource truth

- Reject blanket 1.5× scaling.
- Reject an “allocate all 24 GB” profile.
- Reject disk or swap as planned RAM.
- Reject an unmeasured model, context, KV, batch, heap, pagecache, thread, or concurrency increase.
- Reject a model-size claim based only on parameter count or quantization name.
- Reject automatic model download or replacement.
- Reject hidden truncation, offload, degraded citations, or reduced semantic/structural coverage.

## Scheduling and authority

- Reject a 21-sector map with a missing, duplicate, invented, or unlocated seat.
- Reject a cyclic dependency graph, missing receipt, unmeasured peak/duration, or resource-overcommitted wave.
- Reject concurrent mutation of one durable surface.
- Reject pull outside the compiled ready set.
- Reject a retry over an unresolved `UNKNOWN` effect.
- Reject any movement of approval, signing, roothood, source mutation, canon promotion, provider credentials, or AEN custody caused by resource expansion.

## Sector 14

- Reject language that implies confidential agent memory or SGX/SEV-style enclaves.
- Reject fictional backfill across shutdown, reboot, sleep-over-deadline, or an unobserved hour.
- Reject enlargement of low-footprint security components without component-specific evidence.
- Reject a host signer self-report as proof of an uncompromised host.

## Terminal truth

Only a fully verified, all-21-seat, approved, adopted, and live-read-back result may emit the green token. A package test, scan, patch, benchmark, root signature, broadcast, or partial service restart is not sufficient alone.

# Owner aggregation rule

The three root-owned audit results are combined only after their bytes and detached checksums are admitted. Transport PEACH is not aggregation acceptance.

Global green requires:

```text
CUR0–A0 = CUR0 endpoint + A0 endpoint + C0 canonical verifier
CUR0–C0 = CUR0 endpoint + C0 endpoint + A0 canonical verifier
CUR0–G0 = CUR0 endpoint + G0 endpoint + A0 canonical verifier
```

All sources must bind the same run, program epoch, final atomic transaction, current root subjects, generations/fences, and counters `3/3/1`. A party cannot independently verify its own pair. G0 supplemental observations cannot replace C0/A0 canonical attestations.

The aggregation status `OWNER_COUNTERPARTY_AUDIT_GREEN_ALL_THREE_BOTH_ENDS_CURRENT` is allowed only when A0, C0, and G0 each return their root-specific PASS, all decisive rows match, and all three pass future-modulation conformance with zero live effects.

Any missing endpoint, missing canonical verifier, divergent subject, stale/expired currentness proof, missing custody allocation, counter/epoch/fence mismatch, unknown result, or nonzero audit/modulation effect produces a nongreen aggregation. Do not average, majority-vote, or call it partial green.

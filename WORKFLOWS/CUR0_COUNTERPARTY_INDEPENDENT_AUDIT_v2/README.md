# CUR0 Counterparty Independent Handshake/Custody Audit v2

This package supersedes the earlier CUR0-directed Owner audit for the purpose of counterparty verification.

Send the three root-specific prompts separately:

1. `PASTE_TO_A0_INDEPENDENT_AUDIT.v2.md`
2. `PASTE_TO_C0_INDEPENDENT_AUDIT.v2.md`
3. `PASTE_TO_G0_INDEPENDENT_AUDIT.v2.md`

Each root performs a fresh read-only audit from its own authenticated state. A party root supplies endpoint evidence but cannot independently verify its own pair. The canonical recusal map remains:

```text
CUR0–A0 → C0 verifies
CUR0–C0 → A0 verifies
CUR0–G0 → A0 verifies
```

The Owner aggregation may be green only after all three counterparty results and the required verifier rows resolve to the same current atomic transaction, root handshake subjects, custody-allocation subjects, epoch, generation, fences, and `3/3/1` counters.

Future custody modulation is tested as a schema/conformance capability only. No audit prompt authorizes an actual modulation.

`COUNTERPARTY_ROOT_AUDIT_RESULT.schema.json` is intentionally green-only. A nongreen root must preserve its evidence and exact terminal status without claiming conformance to the green result schema.

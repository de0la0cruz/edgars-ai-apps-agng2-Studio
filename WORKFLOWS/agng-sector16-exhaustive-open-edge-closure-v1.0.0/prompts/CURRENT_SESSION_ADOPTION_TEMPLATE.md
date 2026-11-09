# Sector 16 Current-Session Adoption Payload

Use this payload only after the Sector 16 AEN commitment is
`COMMITTED_VERIFIED`. Replace every placeholder from the manifested live run;
never send an unresolved template.

```text
Adopt AGNG-SECTOR16-EXHAUSTIVE-OPEN-EDGE-CLOSURE/1.0.0 at the next safe task
boundary.

sector16_digest: <64-hex>
closure_register_digest: <64-hex>
row_result_manifest_digest: <64-hex>
source_snapshot_id: <exact-id>
source_manifest_digest: <64-hex>
role_map_digest: <64-hex>
aen_tx_hash: <exact-hash>
aen_height: <positive-integer>
aen_finality_receipt_digest: <64-hex>

Operational consequence:
- Replace the active open-edge queue derived from the 2026-09-02 inventory with
  the exact 104-row terminal successor.
- Preserve the inventory and frozen OPEN_PROBLEMS bytes as history.
- Treat standing aporias as TERMINAL_PRESERVED_NOT_ACTIONABLE_OPEN_WORK.
- Use expiring Sector 16 measurement profiles for yield, concurrency, writer
  batching, and Owner review budget.
- Do not alter your host-qualified identity, parent, pen, capability,
  authority, or effect class.
- Do not acquire source mutation, approval, signing, AEN-writing, public
  posting, or provider credentials from this adoption.
- Continue WRITE_FORWARD only through compiled ready successors.

Return one acknowledgment containing your exact host/lane identity, current
task boundary, all received digests, adoption time, and acknowledgment digest.
Do not claim adoption if any digest or source binding differs.
```

Codex/Claude/Grok instruction files are not assumed to hot-reload. Apply the
payload at the runner's documented safe boundary and restart only where the
current provider contract requires it. A chat message alone is not an adoption
receipt.


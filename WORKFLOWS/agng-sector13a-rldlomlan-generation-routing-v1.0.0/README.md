# Sector 13 A — RLDLOMLAN generation routing

Protocol: `AGNG-SECTOR13A-RLDLOMLAN-GENERATION-ROUTING/1.0.0`

Status: `PACKAGE_RECONSTRUCTED_FROM_RECEIPTS_NOT_ADMITTED`

The S13A zip is **ABSENT** on this host. This seat is reconstructed from:

- dest lock in S13B README
- `.context/relay/sector13a/S13A-20260902T232925Z/` (`admitted: false`, `SWAP_FENCE_HOLDS` missing)
- warehouse `02_PRESENT/RLDLOMLAN_S13/LIVE`

It does **not** invent a new protocol. It does **not** stamp LIVE. `bind-host` stays `admitted=false` until Owner clears `SWAP_FENCE_HOLDS`.

## Dest lock (one root)

```text
<PROJECT_ROOT>/GENERATIONS/RLDLOMLAN/<wave-set-id>/<run-id>/
  == bind ==
GENERATIONS_WAREHOUSE/02_PRESENT/RLDLOMLAN_S13/LIVE/
```

`RLDLOMLAN GENERATIONS/` is a superseded pointer. iCloud is snapshot only. No dual write.

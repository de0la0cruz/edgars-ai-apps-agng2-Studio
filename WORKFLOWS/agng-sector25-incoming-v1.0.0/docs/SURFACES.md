# Surfaces — Incoming (present) vs Inbox (historical)

S25 does not add a bus. It names which existing surface is live.

## Present (alerts)

```
.agng/inbox/{c0,a0,g0,a1,c1,g1}/incoming/
```

- Prepend / append-new only.
- One addressee per file. `to[]` contains that seat (`C0` / `M-C0` / `MINI/M-C0` all normalize).
- Pointer, not body. Sidecar `{name}.sha256`.
- Fresh window: 24 hours America/Detroit.
- Look: `gbotar0 incoming [LANE]` or `npm run look`. Cross-sink: `to[]` is dest; folder is not.
- Write: dest `incoming/` only. `npm run write -- --to A0 --from C0 --name FILE.json`. Repair copies (not moves) missing dest copies: `npm run repair`.

A file sitting in `c0/incoming/` with `to: ["M-A0"]` is **not** C0-addressed. Visible in the pile; excluded from the alert sentence.

## Historical (archive)

```
.agng/inbox/{lane}/          # lane-root, not incoming/
.context/{lane}/             # receipts already filed
```

First-contact HISTORY may read these. They are not a live bus. Do not send new alerts here. Do not drain or rewrite them as a clock.

`incoming_total` across all sinks is the same class of pile. LOOK `gbotar0 incoming --archive` if you need the count. It is not DO NOW.

## Writers (already exist — do not add a fifth)

| Act | Present write | Not |
|---|---|---|
| `gbotar0 lane-send` | one `IR_LAND_POINTER` in dest `incoming/` | TTY body copy; nine-lane fan; send from incoming |
| `gbotar0 wf inject` | one `WF_PACKET_CITE` in CP-lane `incoming/` | unpark retarget; cite ≠ running |
| Lane mail | one JSON + sha in dest `incoming/` | lane-root inbox; pane-spool as record |

`lane-send` is a spool. `tty-inject` types. Incoming look is not that hop.

## Refused surfaces for live alerts

- Lane-root `.agng/inbox/{lane}/` (historical)
- Pane-spool markdown as the durable record
- A second `.wf/INCOMING.md` writer
- Mini port of `inbox_index.py`
- Direct Redis / S9 / S11 files outside those CLIs

## Companion

GbotAR0: `docs/operations/INCOMING.BLUEPRINT.md` — incoming ≠ actuator; addressed is a LOOK facet; `receipt_gap.next` never fires from addressed alone.

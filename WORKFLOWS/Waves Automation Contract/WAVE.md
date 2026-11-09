# WAVE
Only the active wave lives here. Closed waves are archived to `agent/waves/W#.md`.

## HEADER
WAVE_ID: W0
STATE: PENDING
INTENT_REF: PATH.INTENT wave table
LIVE_REF: PATH.LIVE NOW
GATE_PREDICATE: all required lanes DONE or DISPENSED AND remap written
CLOSE_ORIENTATION: unlock the operating map (source index + sector registry + contract loaded)

## LANES
| lane | work order | required? | state | gate predicate | successor budget |
|---|---|---|---|---|---|
| L-docs | Load SOURCE.INDEX + hash current addenda | Y | PENDING | index exists, hashes recorded | 2 |
| L-registry | Fill SECTORS.md from source docs (no invention) | Y | PENDING | 12.5 rows, each with addendum pointer | 2 |
| L-contract | Install CONTRACT.addendum into standing rules | Y | PENDING | agents load addendum on session start | 1 |
| L-harness | Fan-out/fan-in/broadcast files exist and validate | Y | PENDING | schemas present, one dry-run packet | 2 |

## WORK ORDERS
Each row must be closeable without reading chat.

### WO-W0-L-docs-1
GOAL: SOURCE.INDEX.md lists every source document and current addendum.
ACCEPTANCE: file exists; every sector id in SECTORS.md points at a real path or an explicit MISSING.
GATE: index-complete
OUT: agent/SOURCE.INDEX.md

### WO-W0-L-registry-1
GOAL: SECTORS.md has 12.5 registered units from source docs.
ACCEPTANCE: 12 full sectors + 1 hinge/half; no invented names; each row cites a source path.
GATE: registry-complete
OUT: agent/SECTORS.md

## CLOSE CHECKLIST
- [ ] all required lanes terminal
- [ ] broadcasts written
- [ ] FANIN ledger written
- [ ] REMAP appended to PATH.LIVE
- [ ] next WAVE.md drafted
- [ ] FANOUT packets written
- [ ] scan card only in chat

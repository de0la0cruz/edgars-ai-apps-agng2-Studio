# PROMPT KIT — WAVE / GATE / FANIN / REMAP / FANOUT
Use one mode per message. Fill brackets. Chat = scan card only.

────────────────────────────────────────
MODE: FANOUT
Read PATH.INTENT, PATH.LIVE, WAVE.md, SOURCE.INDEX, SECTORS.
Do not implement product code.

Write agent/orders/<WAVE_ID>/L-*.md — one file per lane.
Each order MUST contain:
WAVE_ID / LANE_ID / WO_ID
GOAL (one line)
SCOPE (touch / do not touch)
SOURCE (index rows only)
GATE_PREDICATE (command or file condition)
SUCCESSOR_BUDGET (integer)
ACCEPTANCE (commands)
CLOSE_ORIENTATION (which sector or map gate this unlocks)

Then set WAVE STATE=IN_FLIGHT.
Print scan card. NEED=none unless SOURCE.INDEX is MISSING.

────────────────────────────────────────
MODE: BUILD-WO
Implement only work order [WO_ID] from agent/orders/<WAVE_ID>/.
Successors allowed up to SUCCESSOR_BUDGET.
Each successor must keep the same WO_ID.
Stop at first of: gate UNLOCKED | budget exhausted | double-fail | need decision.
Write broadcast packet.
Do not start another work order.
Scan card.

────────────────────────────────────────
MODE: GATE
Evaluate gate predicate for [WO_ID or LANE_ID or WAVE_ID].
Run the acceptance command.
Output a 4-line card:
GATE: LOCKED|UNLOCKED|DISPENSED
PROOF: <command + result>
MISSING: <one line or none>
NEXT: BROADCAST | BUILD | DECISION
No prose.

────────────────────────────────────────
MODE: FANIN
Read all agent/broadcasts/<WAVE_ID>-*.json and lane artifacts.
Do not edit product code.
Write agent/FANIN.md:

## Wave
## Per lane
lane | state | artifacts | proof | residue
## Decision tree that actually occurred
## Contingencies that bent the planned path
## Discrimination
NECESSARY / ANCILLARY / DISPENSED / CIRCUMVENT
## Ready for remap? Y/N
## NEED (binary or none)

Scan card. STATE stays FANIN until REMAP runs.

────────────────────────────────────────
MODE: REMAP
Read FANIN.md + PATH.INTENT + PATH.LIVE + SECTORS + SOURCE.INDEX.
Append one CALIBRATION block to PATH.LIVE. Do not edit old blocks.
Do not rewrite PATH.INTENT unless a source addendum changed DESTINATION.
Then write the next WAVE.md (archive the old one to agent/waves/).
Rules:
- keep destination
- shorten if a CIRCUMVENT exists
- drop DISPENSED from remaining waves
- park ANCILLARY in agent/BACKLOG.md
- pull STALE sectors onto the driving path
- next wave is the only detailed work package; later waves stay coarse
Scan card.
NEED = Y/N only if DESTINATION would change.

────────────────────────────────────────
MODE: FANOUT-NEXT
If last remap NEED was none or Y was given:
Run FANOUT for the WAVE.md now in place.
If any required SOURCE.INDEX row is MISSING: BLOCKED.

────────────────────────────────────────
MODE: SUCCESSOR
Legal only inside BUILD-WO.
Hypothesis and patch must name:
WAVE_ID LANE_ID WO_ID GATE_PREDICATE
If you cannot name them, refuse and print NEED.
One change. Eval if the lane is harness/eval. Stop when the WO gate can be rechecked.

────────────────────────────────────────
MODE: SECTOR-UNLOCK
Read SOURCE.INDEX rows for [Sxx] and the latest addendum.
Adequation check:
1. What the addendum requires to call this sector UNLOCKED
2. What the codebase/SOP already has
3. Gap = work orders for a future wave, not this chat
Do not implement unless WAVE.md already assigned this sector to an active lane.
Write agent/sectors/Sxx.adequation.md
Scan card.

────────────────────────────────────────
MODE: HANDOFF
Write agent/HANDOFF.md
Goal / constraints / wave state / open WOs / last broadcasts / exact next mode
Stop.

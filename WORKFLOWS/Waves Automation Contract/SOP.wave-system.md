# SOP — Running the wave-gated dual-map
Audience: any coding agent that reads AGENTS.md / CLAUDE.md and this file.
Read order: CONTRACT.addendum.md → PATH.INTENT.md → PATH.LIVE.md → WAVE.md → SOURCE.INDEX.md → SECTORS.md

## Session start
1. Declare mode. If none given, infer from WAVE.md STATE:
   - PENDING → FANOUT
   - IN_FLIGHT → BUILD the next OPEN work order
   - FANIN / REMAP / CLOSED → do not BUILD
2. Print scan card. Do not recap the SOP.
3. If SOURCE.INDEX has MISSING rows for the active wave’s sectors: BLOCKED, one decision packet.

## What you may do without asking
- Read source docs listed in SOURCE.INDEX
- Edit files named in the active work order
- Run the work order’s acceptance command
- Write a BROADCAST packet
- Append to PATH.LIVE only in REMAP mode
- Archive a closed WAVE.md to agent/waves/

## What you may not do
- Invent sector names or addendum content
- Start a successor that does not cite WAVE/LANE/WO/GATE
- Edit PATH.INTENT
- Rewrite PATH.LIVE history
- Open a new wave before REMAP is appended
- Continue successor loops after the work-order gate is UNLOCKED
- Mix FANIN prose with BUILD edits

## Successor rule
Run successors automatically until:
- gate predicate true, or
- successor budget exhausted, or
- same command fails twice, or
- a binary decision is required.

Then BROADCAST and stop. Closing the work order is the objective. Improving the agent is in-scope only when WAVE.md names a harness/eval lane.

## Fan-out
ARCHITECT writes one work-order file per lane under agent/orders/W#/.
Each lane agent reads only its order + SOURCE.INDEX rows it is cited against + the invariant.
No lane reads another lane’s working tree except at FANIN.

## Fan-in
When all required lanes are terminal:
1. Concatenate broadcasts into agent/FANIN.md
2. Classify each delivered artifact: NECESSARY residue / ANCILLARY / DISPENSED / CIRCUMVENT
3. Do not implement
4. Hand to REMAP

## Remap
Append one CALIBRATION block to PATH.LIVE.
Update WAVE.md to the next wave (or write agent/waves/W#.md and replace WAVE.md).
If a newer addendum appeared mid-wave: mark that sector STALE; it becomes NECESSARY on the driving path.
Do not rewrite earlier waves. Recalibrate remaining sequence only.

## Broadcast to architects
Write agent/broadcasts/<wave>-<lane>-<n>.json matching BROADCAST.schema.json.
Chat contains only the scan card + path to the packet.

## Source-doc review
When instructed to review source documents:
- Open only the paths in SOURCE.INDEX for the cited sectors
- Extract: name, latest addendum pointer, obligations that gate unlock, explicit non-goals
- Write those into SECTORS.md and the work order
- Quote file:line. Do not paraphrase doctrine into a new theology
- If two addenda conflict: BLOCKED decision packet, do not pick

## Automation expectation
The human answers only:
- A/B on a decision packet
- Y/N on a remap that changes DESTINATION
- “MODE: FANOUT W#” to start the next wave
Everything else is file-driven.

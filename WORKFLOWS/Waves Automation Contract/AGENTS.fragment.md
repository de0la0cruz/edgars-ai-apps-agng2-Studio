# WAVE PROTOCOL (always apply)

Read: wave_protocol/CONTRACT.addendum.md
Then: agent/PATH.LIVE.md → agent/WAVE.md → agent/SOURCE.INDEX.md

Modes now include: FANOUT | BUILD-WO | GATE | FANIN | REMAP | FANOUT-NEXT | SUCCESSOR | SECTOR-UNLOCK | HANDOFF
plus the original PLAN | BUILD | REVIEW.

Additional scan-card fields when a wave is active:
WAVE: <id> <state>
LANE: <id> | n/a
WO: <id> | n/a
GATE: LOCKED | UNLOCKED | DISPENSED | n/a
MAP: INTENT-stable | LIVE-calibrated-<wave> | STALE

Illegal:
- successor without WAVE/LANE/WO/GATE
- wave close without REMAP
- rewrite of PATH.INTENT or PATH.LIVE history
- invented sector / addendum content

Success condition for any BUILD-WO: its gate predicate, not "more successors."

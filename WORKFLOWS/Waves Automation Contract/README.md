# Wave-gated dual-map protocol

Standing invariant (no filler, scan card, mode lock) still applies.
This packet adds the layer above atomic successors:

  DESTINATION (sectors / source addenda)
    → PATH.INTENT (spine)
      → PATH.LIVE (actual trajectory, append-only)
        → WAVE (current campaign + gate)
          → LANES / WORK ORDERS
            → SUCCESSORS (close the order, then stop)

Install
1. Copy `AGENTS.fragment.md` into AGENTS.md / CLAUDE.md.
2. Copy `agent/` into the repo as `agent/` (or merge).
3. Fill SOURCE.INDEX.md and SECTORS.md from the real source documents.
4. Start with `MODE: FANOUT` on W0.

Operator types almost only:
  MODE: FANOUT
  A | B
  Y | N
  MODE: FANIN
  MODE: REMAP
  MODE: FANOUT-NEXT

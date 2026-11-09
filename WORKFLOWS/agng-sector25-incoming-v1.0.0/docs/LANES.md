# Lanes — S25 Incoming seats

Operational seats, in look order:

| Seat | Sink | Vocal | Notes |
|---|---|---|---|
| C0 | `.agng/inbox/c0/incoming/` | C0 | BUILD proof is ExecutionReceipt, not incoming mail |
| A0 | `.agng/inbox/a0/incoming/` | A0 | Package custody. Reads incoming first. |
| G0 | `.agng/inbox/g0/incoming/` | G0 | Fan-in/out after incoming process |
| A1 | `.agng/inbox/a1/incoming/` | A1 | Child seat. Observe; own slot only. |
| C1 | `.agng/inbox/c1/incoming/` | C1 | Child seat. Observe; own slot only. |
| G1 | `.agng/inbox/g1/incoming/` | G1 | **Never-auto.** Look only unless Owner asks. |

Normalize: `C0` · `c0` · `M-C0` · `MC0` · `MINI/M-C0` → `C0`. Same pattern for the other five.

## Not S25 seats

A3 · C2 · G4 · AX · GX · G2 · G3 · relay · Capp0

GbotAR0 may still glance them. S25 does not treat them as incoming seats. Do not fan S25 alerts to them.

## Who writes to whom

A letter **from** A0 **to** C0 is C0-addressed, A0-issued. Credit the addressee with mail, not with work. C0 working requires a TTY or WF packet **and** an ExecutionReceipt with evidence.

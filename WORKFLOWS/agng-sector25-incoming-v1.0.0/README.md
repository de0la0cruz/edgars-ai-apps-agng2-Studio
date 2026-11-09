# Sector 25 — Incoming

Protocol: `AGNG-S25-INCOMING/1.0.0`

**Incoming is present. Inbox is historical.**

S25 is the application for reading and conveying lane mail in real time. The efficacious surface is **incoming** — fresh, addressed, unread-now. Inbox is the archive. Messages sent to inbox disappear into a pile. Messages sent to incoming are the alert.

This package is small on purpose. GbotAR0 already looks (`gbotar0 incoming`) and already writes pointers (`lane-send`, `wf inject`). S25 supplies the **process that must not be ad hoc**: who is seated, where present lives, what a look means, what a write means, and what is refused.

## Seats

C0 · A0 · G0 · A1 · C1 · G1

Not seats: A3, C2, G4, AX, GX, G2, G3, relay, Capp0. Their mail stays where it is.

## Enter

1. `AGENTS_READ_FIRST.md`
2. `INSTRUCTION.md`
3. `docs/PROCESS.md` · `docs/SURFACES.md` · `docs/LANES.md`
4. `npm run look` (six-lane present glance) or `gbotar0 incoming`
5. `npm run verify` (cheap; does **not** spawn a test suite)

## Status

Owner-GREENLIT (t1807u). Unparked. Admitted. Package `green` flag stays false (not an actuator). Not a fourth bus. Not COSMOS-IL. Not S09. Inbox is historical.

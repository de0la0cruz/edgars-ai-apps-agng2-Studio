# Agents read this first — S25 Incoming

Load this file, then `INSTRUCTION.md`, then `docs/PROCESS.md`. Do not load `WORKFLOWS/S25 Inbox` as SoT.

1. **This sector is Incoming, not Inbox.** Incoming is present. Inbox (lane-root) is historical. Live alerts go to incoming only.
2. **Seats:** C0, A0, G0, A1, C1, G1. Other lanes keep mail; they are not S25 incoming seats.
3. **Look first.** `gbotar0 incoming {OWN_LANE}` before acting. Look is cross-sink: `to[]` is dest, folder is not. Reading addressed mail is the work. A rule already unread in your incoming is not a discovery.
3a. **Write dest.** Every live write carries seated `to[]` and lands in the dest `incoming/`, plus sha. `office` / `lane_id` is issuer. Do not write only the author sink.
4. **incoming ≠ actuator.** Addressed ≠ in flight. Cite ≠ running. Do not send, unpark, approve, or wave because incoming has mail.
5. **Own slot only.** Observe others. Never process / ack / drain / seal / claim a foreign incoming.
6. **Alert = fresh-24h addressed** (`to[]` contains you). `incoming_total` is a pile, not DO NOW.
7. **One writer path.** `lane-send` / `wf inject` already fan a pointer. Do not invent a fifth injector. Do not expand `NEXT_VERBS`.
8. **G1 never-auto.** Do not invent GREEN. Do not unpark this package. Verify is not live.
9. **Resolve by path + protocol.** Path `WORKFLOWS/agng-sector25-incoming-v1.0.0`. Protocol `AGNG-S25-INCOMING/1.0.0`. Never reuse `AGNG-COSMOS-IL-INBOX-LENS/1.0.0`.

# Agents read this first — COSMOS-IL (Inbox Lens)

1. This is an **application overlay**, not a v8 seat and not S09 COSMOS. Official S09 remains `NO_PACKAGE`. Do not mint S09 from this folder.
2. Status: `COSMOS_IL_PROJECTION_ORCHESTRATION_LAYER_NOT_GREEN`. Package verify is not live, not a bus, not an authority plane.
3. Load `INBOX_APP_INSTRUCTION_SET.md` at session start. Long spec is `docs/PROTOCOL.md`. Surfaces and mutation class are `docs/SURFACES.md`.
4. **Visibility is shared as routing topology. Action rights are inbox-local.** Restricted items stay globally visible as safe routing metadata; only `owner_lane` and `audience[]` may read the body. Observe any authorized frontier. Never `process` / `ack` / `drain` / `seal` / `claim` / impersonate a foreign inbox.
5. Chat / Agentastic pane is the **visible lens**. Immutable capsules and receipts are the **work record**. Message streams are not reliable storage for critical results (A2A: Task + Message + Artifact).
6. Do not create a fourth message bus. Project and orchestrate over Agentastic terminal projections, Sector 9 / S15A durable spools, and Sector 11 inbox/outbox.
7. Direct writes to pane-spool markdown, `.agng/inbox/`, Redis, or S9/S11 spool files outside those CLIs are `UNDOCUMENTED_MUTATION`.
8. Emit downstream work only when the **admitted graph state actually changes**. The Symphony runner schedules only a **compiled-ready, lane-addressed capsule**. The forum is observability, not dispatch. Visibility does not establish AEN authority. Unknown effects quarantine. Capsules are one-shot. Host-local notify does not reach Air; Mini↔Air stays on `agng-sector11`. See `docs/EDGES.md`.
9. Join key: `thread_id == beads id == Symphony issue id == critical-map locus`.
10. Dual-pane required: work tree | inbox lens. Work-tree action without `message_id` or explicit `UNRELATED` is a protocol violation.
11. This host is Mini / AG:NG-2. Re-measure `hw.memsize`. Do not pull 14B while the swap fence holds.
12. WRITE_FORWARD. Do not rewrite triad bodies, frozen maps, or the v8 nine packages from this overlay.

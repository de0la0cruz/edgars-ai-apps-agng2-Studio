# INSTRUCTION — S25 Incoming

Protocol: `AGNG-S25-INCOMING/1.1.0`  
Path: `WORKFLOWS/agng-sector25-incoming-v1.0.0`  
Row: 25. Status: Owner-GREENLIT / unparked / admitted. Package `green` flag stays **false** (Incoming ≠ actuator).

This is the operational system for **present-tense alerts** on AGNG2 lanes **C0, A0, G0, A1, C1, G1**.

Predecessor `WORKFLOWS/S25 Inbox` is a COSMOS-IL overlay named Inbox. Keep it on disk as history. Do not load it. Do not share its identity.

## Every hop

| Step | Do | Do not |
|---|---|---|
| 1. Look | `gbotar0 incoming {OWN_LANE}` | Open lane-root inbox as if it were live |
| 2. Own mail | Process items addressed to you (`to[]`) | Touch a foreign incoming |
| 3. Cite | Work-tree act carries `message_id` or explicit `UNRELATED` | Silent mutation |
| 4. Convey | Write the next present line to the dest **incoming/** | Write live alerts to inbox / lane-root |
| 5. Stop | Incoming look is complete. Next verb is STOP unless a different proof says otherwise | Treat addressed as BUILD / in flight |

Standing law: `docs/PROCESS.md`. Surfaces: `docs/SURFACES.md`. Seats: `docs/LANES.md`. Contract: `config/incoming.v1.json`.

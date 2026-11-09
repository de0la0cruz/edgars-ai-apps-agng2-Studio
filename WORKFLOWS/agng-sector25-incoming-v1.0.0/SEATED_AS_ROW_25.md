# SEATED_AS_ROW_25 — S25 Incoming

**At:** 2026-09-10  
**Protocol:** `AGNG-S25-INCOMING/1.0.0`  
**Path:** `WORKFLOWS/agng-sector25-incoming-v1.0.0`  
**Row:** 25 — Incoming (present alerts), not Inbox (historical)

| Field | Value |
|---|---|
| displayName | S25 Incoming |
| seats | C0, A0, G0, A1, C1, G1 |
| custody | M-A0 (package seat). Operational seats are the six. |
| green | false (locked; not actuator) |
| unparked | true |
| admitted | true |
| predecessor | `WORKFLOWS/S25 Inbox` (COSMOS-IL / Inbox-named). Historical. |

Owner seated Incoming as the S25 application. This file is the seat, not a GREEN stamp, not a LIVE stamp, not a map add of row 26.

Predecessor claim (folder name Inbox) is superseded by this protocol and this path. Resolve by **path + protocol**. Never by the old id `AGNG-COSMOS-IL-INBOX-LENS/1.0.0`.


**Owner GREENLIGHT 2026-09-10T19:37:42Z (t1807u):** adopted as SoT. `green` flag stays false. Look ≠ act. Inbox remains historical.

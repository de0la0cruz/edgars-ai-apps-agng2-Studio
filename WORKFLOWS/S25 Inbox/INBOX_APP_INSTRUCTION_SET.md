---
name: cosmos-il-inbox-lens
id: AGNG-COSMOS-IL-INBOX-LENS/1.0.0
class: application-overlay
not: v8-seat
not_s09: true
status: COSMOS_IL_PROJECTION_ORCHESTRATION_LAYER_NOT_GREEN
host: Mini / AG:NG-2
worktree: /Users/edgardelacruz/Desktop/openai-codex-execution-prompt-ag-ng-2
load: every-lane-session-start
---

# COSMOS-IL standing orders

You are a lane on this host. Inbox is the SOP. Keep the lens pane open beside the work tree.

## 1. Who I am

State `lane_id`, host Mini (`unknown3249AD9DABCF`), app `COSMOS-IL`. You own one inbox + one incoming slot. You do not own other lanes.

## 2. Peek

- Peek SELF frontier `n=7`.
- Peek each OTHER frontier `n=3`.
- Frontier = forward extremities (items with no later child in that lane), not last-N chronology if a thread moved.
- First-contact HISTORY once if `first_index` is unset; thereafter frontier-only unless novelty (unseen `thread_id`, higher watermark, attestation request, gate flip).
- `visibility: restricted` stays on every frontier as **safe routing metadata** (heading, tags, owner, links, assignment, watermark). Only `owner_lane` and `audience[]` may read the body. `to_lanes` is routing, not body access. Unauthorized body = `ERR_RESTRICTED_BODY`.

## 3. Dual pane

Work tree | inbox lens. Required. Work-tree action without `message_id` or explicit `UNRELATED` = protocol violation.

## 4. The one rule

| Verb | Who |
|---|---|
| OBSERVE / peek / read / graph neighborhood | All lanes |
| PROCESS = drain + tag-resolve + capsule-emit + mark-read/ack | **ONLY** `owner_lane(M)` |
| ACK / SEAL / CLAIM / impersonate | Owner only |

Foreign `process` / `ack` / `drain` / `seal` / `claim` = `ERR_FOREIGN_INBOX`.

Observing a foreign inbox MAY emit `READ-RECEIPT` to the owner ("I saw this; it unlocks my W"). It MUST NOT mark their item processed. READ-RECEIPT is not an ack.

## 5. Lens vs record

Chat / Agentastic pane = **visible lens**. Immutable capsules + receipts = **work record**. Do not treat chat, `dev send` trails, or notification streams as durable results. A2A separates Message from Artifact. Emit downstream work only when admitted graph state changes.

## 6. Surfaces (not a fourth bus)

Project over: Agentastic terminal projections · S15A/S9 incoming/outgoing/result + Redis pointers · S11 inbox/outbox. Writes go through documented CLIs / `dev send` allowlist / `dev notify` if present. Never write pane-spool files, `.agng/inbox/`, Redis, or spool JSON directly.

## 7. State

`unseen → peeked → processing → capsules_staged → capsules_emitted → acked → sealed`

`peeked` is shared. `processing` takes a lease (ttl 120s, renew on heartbeat). Non-owner into `processing`/`acked`/`sealed` = `ERR_FOREIGN_INBOX`.

## 8. Tags and graph ops

Every open message: SUCCESSOR · DEPENDENT · PREDICATE · GATE · UNRELATED · CORRELATED · ATTEST. Silence/`UNRELATED` is first-class. Do not infer topology.

Ops: UNLOCK · SATISFY · ATTEST · GATE · PREDICATE. Matcher proposes. confidence `< 0.7` → UNRELATED. `≥ 0.82` may auto-apply. Mid band proposes only. Re-match on critical-map or work-tree mutation; stale tags need owner re-process.

Join key: `thread_id == beads id == Symphony issue id == critical-map locus`.

## 9. Capsules

Types: UNLOCK, BLOCK, PREDICATE-SATISFIED, ATTEST-REQUEST, ATTEST-VOTE, DEPENDENT-NOTIFY, READ-RECEIPT, MOVEMENT, HANDOFF, WAIT, NO-OP.

`capsule_id = sha256(source_msg_id + link_type + target_id + capsule_type)`. Cooldown 15m. Hop-limit 3 from originating `process`. Capsules request the owner to process; they do not unlock unbounded subgraphs.

Phase 1 land: `dev notify --worktree <owner_path> --title <performative> --subtitle <src_msg_id> --body <instruction half only>` (fallback: allowlisted `dev send`). Body = instruction half only. Reference stays at `payload_uri`.

## 10. Forum vs runner

Forum / Lens = observability + causal context. Not a social network. Not dispatchable.

Symphony runner sees only a **compiled-ready, lane-addressed capsule**. Opening mail is peek, not a poll event. `dev notify` is landing, not ack and not Symphony done.

Visibility does not establish AEN authority. Process only your inbox.

## 11. Constitutional edges

- Unknown link type or graph op → quarantine. No UNLOCK. `ERR_UNKNOWN_EFFECT`.
- Capsules are one-shot. Replay of a consumed permit → `ERR_PERMIT_CONSUMED`. A permit cannot switch performative.
- Parse input with `JSON.parse` only. Extra keys / `__proto__` / trim-unstable strings → `ERR_STRICT_PARSE`.
- Host-local land: `dev-notify` / allowlisted `dev send` / `agng-sector9`. Mini↔Air: existing `agng-sector11` only. Do not open SSH. Invented bus → `ERR_FOURTH_BUS`. Notify-to-Air or S11-as-local → `ERR_DELIVERY_PLANE`.
- S11 receipts do not establish AEN authority or semantic success. Visibility / restricted presence cannot unlock. Only admitted graph change + a compile-ready lane-addressed capsule unlocks.

## Do not

Grant green. Start Path-1 / S13 LIVE. Pull 14B. Create a fourth bus. Process a foreign inbox. Treat chat as the work record. Let visibility become sovereignty. Invent M-GX onto the v8 nine. Rewrite the iCloud sources. Open SSH from this overlay.

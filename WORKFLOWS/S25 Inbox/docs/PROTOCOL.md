# COSMOS-IL protocol

Status: `COSMOS_IL_PROJECTION_ORCHESTRATION_LAYER_NOT_GREEN`  
Protocol: `AGNG-COSMOS-IL-INBOX-LENS/1.0.0`

Instruction-set skill (every lane loads): `../INBOX_APP_INSTRUCTION_SET.md`. This file is the long spec.

## Objects

| Object | Meaning |
|---|---|
| Lane | One Agentastic worktree + one agent session + one **owned** inbox + one incoming slot |
| Message (M) | Canonical record with **instruction half** + **reference half**. Chat shows instruction. Reference lives at `payload_uri`. |
| Link | Typed edge from M to a work-tree node / critical-map node / other M / other lane inbox item |
| Capsule | Outbound actuation packet auto-emitted when a link fires **and** admitted graph state changes |
| Attestation | Multi-party fact requiring N-of-M lane acks before unlock |

Join key: `thread_id == beads id == Symphony issue id == critical-map locus`.

## Ownership axiom

- **PROCESS** = drain + tag-resolve + capsule-emit + mark-read/ack. Only `owner_lane(M)`.
- **OBSERVE** = read frontier (top N) of any inbox/incoming. All lanes.
- **HISTORY** = first-contact full scan once; thereafter frontier-only unless novelty (unseen `thread_id`, higher watermark, attestation request, gate flip).
- Never `process` / `ack` / `drain` / capsule-as-owner on a foreign inbox.
- Observing MAY emit `READ-RECEIPT` to the owner. It MUST NOT mark their item processed.

`owner_lane` is immutable after mint. Incoming items with no owner take a claim lock (`INSERT … WHERE owner IS NULL`). Dual-processing is a protocol fault.

## State machine

```
unseen → peeked → processing → capsules_staged → capsules_emitted → acked → sealed
```

- `peeked` is shared.
- `processing` requires owner + lease (ttl 120s, renew on heartbeat).
- Any non-owner transition into `processing` / `acked` / `sealed` = `ERR_FOREIGN_INBOX`.
- `forum.process(id, slice_hash?)`: `slice_hash` mismatch → re-peek, do not process.

## Link types (normative)

| Type | Effect |
|---|---|
| SUCCESSOR | Processing M unlocks node(s) W |
| DEPENDENT | Node W cannot close until M is processed |
| PREDICATE | M asserts P; capsules fire only if P holds |
| GATE | Barrier; successors stay blocked until M + attestations |
| UNRELATED | Explicit null tag. Do not infer. Silence is first-class. |
| CORRELATED | Same critical-map locus, no causal unlock |
| ATTEST | This M is a vote toward a multi-party fact |

## Graph ops

Tags are graph operations, not free text: `UNLOCK` · `SATISFY` · `ATTEST` · `GATE` · `PREDICATE`.

## Capsule types

`UNLOCK` · `BLOCK` · `PREDICATE-SATISFIED` · `ATTEST-REQUEST` · `ATTEST-VOTE` · `DEPENDENT-NOTIFY` · `READ-RECEIPT` · `MOVEMENT` · `HANDOFF` · `WAIT` · `NO-OP`

Envelope (A2A-shaped):

```
{id, from, to, performative, work_tree_ids, critical_map_ids, source_message_id, payload_uri, requires_ack}
```

Delivery writes to the **target lane's incoming slot** via existing transports. Host-local: Agentastic notify / allowlisted `dev send` / `agng-sector9`. Mini↔Air: existing `agng-sector11` only. This overlay does not open SSH. Owner processes; others only see. See `EDGES.md`.

### Idempotency

`capsule_id = sha256(source_msg_id + link_type + target_id + capsule_type)`  
Cooldown: 15 minutes per key. Hop-limit: 3 from originating `process`. Relay drops duplicates. Capsules do not emit unbounded `UNLOCK` of subgraphs; they request the owner to process.

## Constitutional edges

Unknown link types or graph ops quarantine the message (`UNKNOWN_QUARANTINED`, `ERR_UNKNOWN_EFFECT`) and emit no UNLOCK. Capsules carry a one-shot permit; replay is `ERR_PERMIT_CONSUMED`. CLI and overlay input use strict JSON (`ERR_STRICT_PARSE`). S11 receipts do not establish AEN authority or semantic success. Visibility cannot unlock.

## Matcher

COSMOS matcher **proposes** links. confidence `< 0.7` → leave `UNRELATED` (no tag). Mid band proposes only. `≥ 0.82` may auto-apply. Never invent topology. Re-run on critical-map or work-tree mutation under a live message; bump `slice_hash`; stale tags get `state: stale` and require owner re-process.

## Symphony tracker adapter

Symphony is a **minimal scheduler/runner** around an authoritative tracker and isolated workspaces. It is not a social network and not a general workflow database.

The inbox graph is the tracker adapter. The forum is observability and causal context. **Opening mail is not dispatch.** Only a compiled-ready, lane-addressed capsule is dispatchable work. Visibility does not establish AEN authority.

| Symphony | COSMOS-IL link |
|---|---|
| blocked_by | predicate, barrier, or gate |
| unblocks / ready | successor or unlocks |
| parent/child | dependent |
| needed_by_n | gate (`k_of_n`) |
| issue done | incoming event on assigned lane, regex-tagged, owner processes |

Runner poll source = dispatchable capsules only. Observability poll = all frontiers. Workspace = existing Agentastic worktree; do not double-isolate.

See `TRACKER_ADAPTER.md` and `machine/tracker-adapter.v1.json`.

## Restricted

`visibility: restricted` is globally visible as **safe routing metadata** (id, owner, subject, instruction-half tags, assignment, links, watermark, `audience`). That is public topology. The **body** (`reference.body_ref`, `payload_uri`, citations, payload) is readable only by `owner_lane` and `audience[]`. `to_lanes` addresses routing; it does not grant body access. Unauthorized body read = `ERR_RESTRICTED_BODY`. Restricted visibility does not make the item dispatchable and does not establish AEN authority.

## Forum vs silo

Public ledger of frontiers: watermark + last 5 instruction-summaries (not full reference). Restricted items remain on the ledger as headings and tags. Shared Chat pane = the Lens. The app interlinks. Unrelated stays untagged.

## MCP Layer C (Phase 2 signatures; Phase 1 is files + notify)

`forum.peek_lane` · `forum.read_message` (no ack) · `forum.graph_neighborhood` · `forum.critical_map_slice` · `forum.work_tree_slice` · `forum.who_owns` · `forum.process` · `forum.ack` · `forum.attest` · `forum.seal` · `forum.emit_capsule`

All foreign mutations throw `ERR_FOREIGN_INBOX`.

## Storm control

Hop-limit 3. GATE required on fanout `> k`. Idempotent capsule ids. Token blowup avoided by frontier-only + `payload_uri`.

# COSMOS-IL — Inbox Lens

Projection-and-orchestration layer over three existing inbox surfaces. **Not a fourth message bus. Not an authority plane. Not a v8 seat. Not S09 COSMOS.**

Status: `COSMOS_IL_PROJECTION_ORCHESTRATION_LAYER_NOT_GREEN`

## Boundary

Every authorized message is visible as a shared causal graph. **Restricted** items stay on that graph as safe routing metadata; only the owner and named `audience[]` may read the body. Action rights remain inbox-local. A lane may observe another lane's feed. It cannot claim, acknowledge, close, or impersonate that lane's work.

Chat / Agentastic pane is the **visible lens**. Immutable capsules and receipts are the **work record**. The inbox graph is a **Symphony tracker adapter**: the runner schedules only a compiled-ready, lane-addressed capsule. The forum stays observability. Visibility does not establish AEN authority. Downstream work emits only when the admitted graph state actually changes.

## Surfaces

| Sense | Package / office | Supported write |
|---|---|---|
| Agentastic terminal inbox projections | `.agentastic/` + `dev` CLI | `dev send` to allowlisted `terminal_id`; `dev notify` if the live CLI exposes it |
| Sector 9 durable incoming/outgoing/result + Redis pointers | S15A `agng-sector9-agent-peer-fabric-v1.0.13-mini-host-binding-successor` (dir still says 9) | `agng-sector9` consume / dispatch / put-capsule / consume-result |
| Sector 11 cross-host inbox/outbox | `agng-sector11-dual-host-mirror-fabric-v1.0.0` | `agng-sector11` create / pending / consume / complete |

Host-local landing stays on notify / allowlisted `dev send` / `agng-sector9`. Mini↔Air landing stays on `agng-sector11`. This overlay does not open SSH. S11 receipts do not establish AEN authority or semantic success.

Undocumented: writing pane-spool markdown, `.agng/inbox/`, Redis keys, or spool JSON outside those CLIs. Inventing `cosmos-il-ssh` or a COSMOS bus is `ERR_FOURTH_BUS`.

## Phase 1

Files + notify + this instruction set. No new daemon. MCP Layer C signatures are encoded; execution is Phase 2.

## Enter

1. `AGENTS_READ_FIRST.md`
2. `INBOX_APP_INSTRUCTION_SET.md`
3. `docs/PROTOCOL.md` · `docs/TRACKER_ADAPTER.md` · `docs/STEAL.md` · `docs/EDGES.md`
4. `node --test` then `npm run manifest` then `npm run verify`

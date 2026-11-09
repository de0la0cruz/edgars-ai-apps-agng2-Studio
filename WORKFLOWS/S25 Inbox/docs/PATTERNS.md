# External patterns (fitness-ranked; stolen, not reseated)

| Source | Keep | Invert / refuse |
|---|---|---|
| MCP Agent Mail | fetch/send/reply/ack; dual store idea; ACK + overdue; inbox reads scoped to caller for **processing** | Invert **visibility** (forum). Keep exclusive processing. Contact policy OPEN inside this host project. Isolation must not become a silo. |
| Beads | Dep types: blocks, parent-child, conditional-blocks, waits-for, related. `bd ready` = topological unlock. `--claim`. Gate issues. | Work tree already exists as Agentastic worktree. Do not double-isolate. |
| OpenAI Symphony | Poll → eligible issues → session → tracker state machine. Opening mail is the poll event. | Actuation target only. Per-issue workspace = existing worktree. |
| AgentAZAIl / ASMTP / AIP | Mailbox-as-directory; headers-push / bodies-fetch; filesystem is truth; signed outbox | Capsule = signed envelope via S9/S11, not a new daemon |
| A2A | Task + Message + Artifact + AgentCard. Capsule envelope shape. | Message stream ≠ artifact store |
| G'CP | Messages as graph ops | Tags: UNLOCK, SATISFY, ATTEST, GATE, PREDICATE |
| Nylas/LobsterMail | Claim lock `INSERT … WHERE owner IS NULL` | Never two lanes process the same item |
| Matrix/Synapse | `prev_events`; forward extremities = top of inbox | Peek extremities, not raw recency |

MCP Agent Mail tools (`fetch_inbox`, `send_message`, …, `resource://inbox/{agent}`) are Phase 2. Phase 1 is files + notify + instruction set.

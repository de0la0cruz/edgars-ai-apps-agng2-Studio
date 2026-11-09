# Research Report — AG:NG Inbox Symphony

## Executive conclusion

The correct construction is not a shared chat room that executes every link it
detects. It is a **causal work projection** over the already-authoritative
critical map, worktree receipts, Agentastic sessions, Sector 9 transport,
Sector 11 Mini–Air routing, and AEN gates.

All authorized lanes may see the public forum projection. Each lane receives an
independent observation cursor. Only the exact `action_owner` may claim or
return that inbox item. Automatic downstream movement occurs only after a
proof-bearing result or an externally admitted node-state change—not merely
because a message was opened. This preserves the requested rhizomic visibility
without turning prose, inference, or attention into authority.

## Local findings

The project already contains three related but non-equivalent inbox surfaces:

1. Agentastic's durable per-terminal notification inbox;
2. the project-level `.agng/inbox/<root>/incoming` work capsule convention;
3. Sector 9 and Sector 11 transport spools and receipts.

It also contains an admitted design for typed critical-map nodes, exact
worktree revisions, content-addressed capsules, `ready-last` publication,
idempotency, bounded wakes, per-resource writers, Mini/Air counterpart routing,
and sticky `UNKNOWN` effects. A fourth independent event bus or a shared
writable inbox would duplicate those planes and create a second success claim.

Inbox Symphony therefore adds only the missing join:

- a typed message envelope that cites the current critical-map digest and node;
- a public/read-only causal view across lanes, with restricted bodies always
  digest-only in that projection;
- own-inbox-only claim and result operations;
- a compiled ready-set projection;
- bounded proof-bearing fan-out intents;
- a tracker view usable by an OpenAI Symphony-style scheduler;
- fixed digest-only Agentastic wake directives.

## Internet research findings

### Agentastic

Agentastic's supported `dev` interface discovers running instances through a
Unix socket and exposes structured session, terminal, worktree, split, send,
and notification operations. Its `dev send` operation types into the target
terminal and also appends to the terminal's durable inbox. Durable
notifications are associated with exact terminals/worktrees and are maintained
with locks, bounded history, and atomic synchronization. These facts support a
session-bound wake surface; they do not establish that a sent directive was
executed or that a task completed.

Sources: [Agentastic system-wide CLI](https://www.agentastic.dev/docs/reference/dev-system),
[Agentastic notifications](https://www.agentastic.dev/docs/features/notifications),
[Agentastic worktrees](https://www.agentastic.dev/docs/how-to/git-worktrees).

### OpenAI Symphony

OpenAI's Symphony release presents an engineering preview and a minimal
reference implementation for turning tracker work into isolated workspaces and
agent runs. Its specification separates tracker polling, eligibility,
reconciliation, workspace preparation, bounded concurrency, and observability.
It dispatches only work that is active, unblocked, not already running or
claimed, and within available capacity. Its explicit non-goal is to be a
general-purpose workflow engine or rich UI.

The adaptation is consequently a narrow tracker provider named `agng_inbox`.
Inbox Symphony remains the causal projection and policy compiler; Symphony may
consume only the exact lane's normalized, already-compiled `dispatchable`
issues. The upstream preview does not ship this project-specific adapter, so an
installer must capability-probe and register it rather than pretending it is
present.

Sources: [OpenAI harness engineering](https://openai.com/index/harness-engineering/),
[OpenAI Symphony repository](https://github.com/openai/symphony),
[Symphony specification](https://github.com/openai/symphony/blob/main/SPEC.md).

### A2A task semantics

The A2A protocol distinguishes messages from tasks and artifacts. Messages are
communication turns; tasks have durable lifecycle state; artifacts are the
task's outputs. Critical information should not depend on message history
alone, and streaming clients must tolerate repeated events and validate task
identity. Inbox Symphony follows that separation: a message attracts and
contextualizes work, while content-addressed artifacts and receipts close it.

Source: [A2A protocol specification](https://a2a-protocol.org/latest/specification/).

### Event identity and trace propagation

CloudEvents requires stable event identity attributes, including `id`,
`source`, `specversion`, and `type`, and treats the `source` plus `id` pair as a
uniqueness boundary. W3C Trace Context separates a trace identifier from the
current parent span and warns that trace metadata can reveal topology or
correlation information. Inbox Symphony adopts opaque message IDs, trace IDs,
causation IDs, parent IDs, hop counts, and idempotency keys while keeping paths,
secrets, and sensitive bodies out of public headers.

Sources: [CloudEvents specification](https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md),
[W3C Trace Context](https://www.w3.org/TR/trace-context/).

### Stream and storage semantics

Redis Streams consumer groups distribute entries among consumers; they do not
give every consumer an independent copy. Therefore a single shared consumer
group is wrong for a forum that every lane must observe. Independent cursors or
groups are necessary for observation, while actual work queues remain
lane-specific. SQLite WAL allows concurrent readers with one writer on the same
host, but its WAL design is not a cross-host shared-filesystem primitive. The
package consequently uses one host-local, hash-chained append-only JSONL
journal and relies on Sector 11 for cross-host immutable transport.

Sources: [Redis Streams](https://redis.io/docs/latest/develop/data-types/streams/),
[SQLite WAL](https://www.sqlite.org/wal.html).

### Injection, agency, and schema discipline

OWASP's LLM guidance treats prompt injection and excessive agency as distinct
risks. Retrieval text, inbox bodies, repository content, and tool outputs must
remain untrusted data. The model should receive least privilege, constrained
tools, and approval for high-impact effects. JSON Schema's closed-object
mechanisms and RFC 8785 canonical JSON support strict envelopes and stable
hash/signature inputs. This package adds duplicate-key rejection, dangerous-key
rejection, exact fields, canonical hashing, fixed wake text, no body
interpolation, effect classes, and one-shot permits.

Sources: [OWASP prompt injection prevention](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html),
[OWASP LLM Top 10](https://genai.owasp.org/llm-top-10/),
[JSON Schema object reference](https://json-schema.org/understanding-json-schema/reference/object),
[RFC 8785](https://www.rfc-editor.org/rfc/rfc8785).

## Design decision record

| Question | Decision | Reason |
|---|---|---|
| One shared chat history? | Shared projection, independent cursors | Everyone stays current without one reader draining another's state |
| Opening a message emits capsules? | No | Reads are observations, not proof events |
| What triggers fan-out? | Owner result or admitted state delta | Actual topology change is required |
| Can another lane process visible work? | No | Visibility is not custody |
| Can message edges schedule work? | Only if already admitted in critical map | Prevents prose or LLM inference becoming authority |
| One global work queue? | No | Each lane receives only its exact target intents |
| One cross-host database? | No | Sector 11 transports immutable capsules; journals remain host-local |
| Full message in terminal wake? | No | Fixed directive carries only validated IDs and digest |
| Automatic effectful work? | No | Existing AEN/Owner gate remains decisive |
| Unknown delivery outcome? | Sticky quarantine | Prevents duplicate effect |

## Limitations

- The application is cooperative within one macOS user account. It does not
  provide hostile same-user isolation.
- It does not infer a canonical dependency graph from prose. Proposed links are
  visible but non-effectful until separately admitted.
- It cannot make eighteen tasks reachable when the current DAG exposes fewer
  than eighteen ready, nonconflicting nodes.
- A successful `dev send` is an attention acknowledgment, not task completion.
- Cross-host order is partial; the UI must not invent a total order.
- OpenAI Symphony remains a preview. The custom adapter requires an explicit
  implementation and capability probe.
- Activation requires live host facts that were unavailable during package
  construction.

## Recommendation

Install first in shadow mode on Mini, bind the exact live critical map and
Agentastic sessions, replay a bounded history for independent lane cursors, and
run the negative canaries. Then enable automatic delivery only for
`READ_ONLY`, `READ_VERIFY`, and `LOCAL_LOW` intents under exact one-shot
permits. Keep every other effect at the existing AEN gate. Extend to Air only
through the already-admitted Sector 11 counterpart route.

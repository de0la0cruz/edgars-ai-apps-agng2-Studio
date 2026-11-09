# Research findings and corrections

Research was resolved against primary project documentation on 2026-08-15.

## Adopt now

### A2A

The Linux Foundation Agent2Agent protocol is the right interoperability model.
The official project defines Agent Cards, task lifecycle, JSON-RPC, REST, gRPC,
streaming, and asynchronous operation. The official JavaScript SDK released
v1.0.0 on 2026-07-22. Sector 9 emits the v1 Agent Card shape, places its local
digest-reference declaration in `capabilities.extensions`, and signs the card
as RFC 7515 JWS over an RFC 8785-canonicalized payload. It does not mix the v1
card with retired v0.3 discovery aliases.

Primary sources:

- https://a2a-protocol.org/latest/specification/
- https://a2a-protocol.org/latest/whats-new-v1/
- https://github.com/a2aproject/A2A
- https://github.com/a2aproject/a2a-js/releases/tag/v1.0.0

### Redis Streams

Redis is an in-memory data store and broker, not shared memory. Streams and
consumer groups provide the needed acknowledgement and pending-entry recovery.
Pub/Sub is excluded because Redis documents it as at-most-once. AOF `everysec`
and the durable spool provide bounded recovery; neither replaces the AEN
ledger.

Primary sources:

- https://redis.io/docs/latest/develop/data-types/streams/
- https://redis.io/docs/latest/develop/pubsub/
- https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/
- https://redis.io/docs/latest/operate/oss_and_stack/install/install-stack/homebrew/

### Agentastic `dev`

Agentastic officially supports programmatic control. Its system `dev` CLI
discovers live instances and speaks JSON-RPC v2 over the same Unix socket as
the in-app CLI. It can list agents, send to an exact terminal, tail output, and
submit bounded tasks. This is the supported adapter; direct inbox mutation is
unnecessary.

Primary sources:

- https://www.agentastic.dev/docs/reference/dev-system
- https://www.agentastic.dev/docs/reference/dev-internal
- https://www.agentastic.dev/docs/installation

### OpenTelemetry

OTel is retained for passive traces, metrics, and logs only. The Collector can
batch, retry, encrypt, and filter telemetry, but OTel is not a task bus and
never triggers execution. A collector is optional for the first cutover;
local JSONL spans are always available.

Primary sources:

- https://opentelemetry.io/docs/
- https://opentelemetry.io/docs/collector/
- https://opentelemetry.io/docs/languages/js/exporters/

## Do not install on the critical path

### ACP

IBM's Agent Communication Protocol was REST-based, not a compressed binary
transport, and its project has been unified into A2A. Installing ACP beside A2A
would create duplicate semantics.

Source: https://a2ac.io/projects/acp-beeai

### OpenAI Swarm

Swarm was an educational handoff pattern. Current OpenAI agent work uses the
Agents SDK. Sector 9 adopts the useful stateless handoff idea but does not
install a second scheduler or obsolete package.

Sources:

- https://github.com/openai/swarm
- https://openai.github.io/openai-agents-python/handoffs/

### Microsoft Agent Framework

Agent Framework provides graphs, state, and A2A, but installing it now would
duplicate the AEN scheduler and Agentastic runtime. A future compatibility
adapter can talk to Sector 9 through A2A without replacing either.

Source: https://learn.microsoft.com/en-us/agent-framework/overview/

### Omnigent

Omnigent exists, but its own project describes an alpha meta-harness. Running
it beside Agentastic would introduce a competing session, sandbox, credential,
and orchestration plane. It is parked for an isolated comparison, not installed
into the live worktree.

Sources:

- https://github.com/omnigent-ai/omnigent
- https://omnigent.ai/faq

### Broad DTrace or EndpointSecurity surveillance

The package never asks the Owner to weaken System Integrity Protection. Broad
DTrace syscall capture is noisy and privileged. EndpointSecurity requires an
Apple entitlement and a system extension. Sector 9 instead captures exit codes
and bounded stderr from processes it launches and watches only exact worktree
state directories. EndpointSecurity remains a separately reviewed future lane.

Sources:

- https://support.apple.com/guide/security/system-integrity-protection-secb7ea06b49/web
- https://developer.apple.com/documentation/endpointsecurity
- https://developer.apple.com/system-extensions/
- https://developer.apple.com/library/archive/documentation/Darwin/Conceptual/FSEvents_ProgGuide/TechnologyOverview/TechnologyOverview.html

### Cross-provider KV-cache sharing

MLX and vLLM-style prefix caches can accelerate repeated prefixes inside one
compatible local model/runtime. They cannot transfer raw attention state among
cloud Claude Code, Codex, and Grok. MLX local inference is therefore optional
and parked; the live optimization is provider-neutral content-addressed context
deduplication.

Sources:

- https://github.com/ml-explore/mlx-lm
- https://docs.vllm.ai/en/latest/getting_started/quickstart/
- https://github.com/vllm-project/vllm-metal

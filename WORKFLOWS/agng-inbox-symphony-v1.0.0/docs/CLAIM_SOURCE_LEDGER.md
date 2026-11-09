# Claim–Source Ledger

| Claim used in this package | Primary source | Package consequence |
|---|---|---|
| Agentastic discovers and controls sessions through a structured `dev` interface and Unix socket | [Agentastic `dev` system](https://www.agentastic.dev/docs/reference/dev-system) | Bind terminal and instance IDs; do not scrape UI state |
| `dev send` addresses a terminal and appends to its durable inbox | [Agentastic `dev` system](https://www.agentastic.dev/docs/reference/dev-system) | Treat it as an attention/wake acknowledgment only |
| Agentastic worktrees isolate concurrent branches | [Agentastic worktrees](https://www.agentastic.dev/docs/how-to/git-worktrees) | Bind each work item to an exact current worktree revision |
| Symphony schedules tracker work into isolated workspaces with bounded concurrency | [OpenAI harness engineering](https://openai.com/index/harness-engineering/) | Project capsule intents as lane-scoped tracker issues |
| Symphony reconciles tracker state, claims, running work, capacity, and retries | [Symphony specification](https://github.com/openai/symphony/blob/main/SPEC.md) | Reconcile before dispatch; never dispatch prose directly |
| The public Symphony repository is experimental/reference software | [OpenAI Symphony repository](https://github.com/openai/symphony) | Capability-probe; no false claim that `agng_inbox` ships upstream |
| A2A messages, tasks, and artifacts have distinct semantics | [A2A specification](https://a2a-protocol.org/latest/specification/) | Keep result artifacts and receipts outside chat messages |
| CloudEvents uses stable event identity and source metadata | [CloudEvents specification](https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md) | Use opaque IDs, origin lanes, immutable event records, and dedupe |
| Trace propagation needs explicit parentage and has privacy risks | [W3C Trace Context](https://www.w3.org/TR/trace-context/) | Carry opaque trace/causation IDs; exclude secrets and private paths |
| Redis consumer groups partition stream work among consumers | [Redis Streams](https://redis.io/docs/latest/develop/data-types/streams/) | Use independent observation cursors; keep work ownership lane-local |
| SQLite WAL is a same-host readers/one-writer mechanism, not a network filesystem design | [SQLite WAL](https://www.sqlite.org/wal.html) | Keep journals host-local; cross hosts via Sector 11 |
| Prompt injection and excessive agency require separate controls | [OWASP prompt-injection guidance](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html), [OWASP LLM Top 10](https://genai.owasp.org/llm-top-10/) | Untrusted content, fixed directives, least privilege, effect gates |
| Closed object schemas prevent silent extra-field drift | [JSON Schema object reference](https://json-schema.org/understanding-json-schema/reference/object) | Strict schemas and exact-key runtime validation |
| Canonical JSON enables repeatable cryptographic hashing | [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785) | Canonical event/envelope serialization and digest binding |

Local project contracts used as constitutional inputs are identified at
installation by exact path and SHA-256. They include the active AEN contract,
critical map, role map, Sector 9 transport, Sector 11 mirror fabric, Sector
12.5 publication ring, Sector 14.2 invariants, Sector 15A peer fabric if
admitted, and Sector 16 ready-set/closure contracts. The package does not embed
or silently supersede their mutable current locations.


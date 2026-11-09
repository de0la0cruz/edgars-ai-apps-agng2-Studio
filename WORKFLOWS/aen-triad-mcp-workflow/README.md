# AEN Triad MCP Workflow

Version `1.0.0` is a local-first, root-agnostic control plane for three peer operative roots:

- `C0` — Codex domain root
- `A0` — Claude domain root
- `G0` — Grok domain root

Agentastic remains the terminal host and human/agent workspace. This package adds the shared MCP protocol substrate beneath those terminals: an append-only local continuity ledger, task-scoped custody tokens, critical-path scheduling, immutable PEACH publications and receipts, pair-specific handshakes, W5–W8 readiness evidence, production gates, and an owner-only terminal surface.

The package is corrective and additive. It does not assume that an earlier bridge is healthy, does not overwrite an existing same-name MCP server, does not import private provider chat history, and does not write to the not-yet-live AEN Cosmos chain. Installation proceeds `audit → plan → owner apply → vendor health checks → live root challenges → pair/readiness ceremonies`.

## What is executable

- A real MCP stdio server built with the official Model Context Protocol SDK.
- The exact same universal root prompt delivered as MCP initialization instructions and a readable resource to all three providers.
- One shared SQLite continuity ledger using WAL, immediate transactions, foreign keys, exact-byte digests, and an append-only SHA-256 event chain.
- A work-package validator and DAG scheduler.
- Multiple work orders per workflow, each with serial waves; independent orders and safe tasks advance concurrently.
- Atomic, fenced custody allocation with shared reads and exclusive conflicting operations.
- Two-stage PEACH receipts (`RECEIVED`, then exact-byte `VERIFIED_ACCEPTED`).
- Three distinct pair ceremonies (`A0-C0`, `A0-G0`, `C0-G0`) with the third root as independent validator.
- W5–W8 evidence for every root, each independently validated.
- Cryptographically signed owner authorization receipts.
- An interactive terminal UI for requests, lanes, custody, task status, gates, and ledger integrity.
- Source-verified adapters for current Codex, Claude Code, Grok Build, and Agentastic interfaces.

## What it deliberately does not do

- It does not turn MCP into shared hidden model memory. Only published artifacts and capsules are shared.
- It does not assign permanent model-branded roles. Role and authority are task-local and custody-derived.
- It does not auto-seize custody because the owner addressed a model.
- It does not evict a root after an arbitrary silence timeout. Expiration makes custody stale and starts recovery; it does not authorize reassignment.
- It does not install an unreviewed third-party broker, expose a general shell executor, auto-commit Git changes, or interpolate model text into SQL.
- It does not sign/broadcast Cosmos transactions, change Supabase, or deploy Netlify. Those surfaces are parked until all seven external gates and an explicit owner receipt are green.

## Fast path on the Mac

```bash
cd aen-triad-mcp-workflow
npm ci --ignore-scripts
npm test
node src/cli.js audit
node src/cli.js plan
```

Review the plan. Installation is intentionally a separate owner action:

```bash
node src/cli.js install --apply --confirm INSTALL_AEN_TRIAD
```

Then open the owner surface inside an Agentastic terminal:

```bash
node src/cli.js agentastic owner-pane
```

The server delivers the universal prompt during MCP initialization. You can also copy the same bytes manually to all three terminals as a visible cross-check:

```bash
node src/cli.js prompt --copy
```

Each root must use `aen_attest` twice: first to obtain a challenge and again to echo it exactly with the same concrete endpoint subject. A config entry or a successful `mcp list` is not a root attestation.

See [docs/INSTALL_MACOS.md](docs/INSTALL_MACOS.md), [docs/PROTOCOL.md](docs/PROTOCOL.md), [docs/CANONICAL_CONTEXT.md](docs/CANONICAL_CONTEXT.md), and [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).

`config/work-package.example.json` is the compact single-order shorthand. `config/multi-work-order.example.json` shows the canonical multi-order envelope.

## Primary commands

```text
aenmesh audit                         read-only provider/host audit
aenmesh plan                          exact additive mutation plan
aenmesh install --apply --confirm …   owner-authorized provider registration
aenmesh status                        protocol snapshot
aenmesh tui                           owner terminal UI; open/pause/dead workflow, lane, or task
aenmesh prompt --copy                 copy the universal prompt on macOS
aenmesh verify                        host + protocol verification bundle
aenmesh manifest                      source-byte manifest
```

The database defaults to `~/.aen-mesh/state/aen-continuity.sqlite3`. Override it consistently with `--db` during owner commands and `AEN_MESH_DB` in root MCP configuration.

## Canonical precedence

Within this package, conflicts resolve in this order:

1. Current owner authorization and platform safety/permission rules.
2. Current-epoch ledger evidence and independently validated receipts.
3. `prompts/UNIVERSAL_ROOT_PROMPT.md` and `docs/PROTOCOL.md`.
4. The recovered continuity capsule in `docs/CANONICAL_CONTEXT.md`.
5. Older reference material, retained only as historical design input.

No document can manufacture evidence that is absent from the ledger.

## Graphify (mandatory search layer)

Graphify is installed for **Claude Code** and **Codex**.  
**Grok (G0) is the host operator only** (CLI + skill registration + graph build). Grok is not a native Graphify assistant platform.

### Artifacts

- Briefing: `graphify-out/GRAPH_REPORT.md`
- Graph: `graphify-out/graph.json` (query; do not ingest whole)
- Live notice: `GRAPHIFY_ADOPT_NOTICE.md` (if present, treat install as done)

### Commands

| Client | Rebuild / skill invoke | Query |
|--------|------------------------|--------|
| Claude Code | `/graphify .` | `graphify query "…"` |
| Codex | `$graphify .` | `graphify query "…"` |
| Grok operator | shell `graphify .` | shell only |

Also: `graphify path "A" "B"` · `graphify explain "node"` · `graphify . --update`

### Rules (Claude + Codex sessions)

1. Consult `GRAPH_REPORT.md` before Grep, Glob, or recursive file reads.
2. Open only files the graph names.
3. If graph missing/stale, prefer asking G0/operator to rebuild — or rebuild once if CLI is available and policy allows.
4. Never graph or commit secrets (`.env`, keys, validator priv files).
5. Mid-session agents should not fight host package installs; G0 owns host ops.

### Skills

- `.claude/skills/graphify/SKILL.md`
- `.agents/skills/graphify/SKILL.md`

PyPI package: `graphifyy` (two y). CLI: `graphify` (one y).

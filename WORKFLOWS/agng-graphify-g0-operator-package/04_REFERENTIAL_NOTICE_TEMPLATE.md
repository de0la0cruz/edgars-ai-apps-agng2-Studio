# GRAPHIFY_ADOPT_NOTICE

**Status:** ACTIVE — Claude + Codex adopt in-session; no restart  
**Operator:** G0 (Grok) — host install only; not a Graphify chat runtime  
**Installed at:** <ISO timestamp>  
**Repo / worktree root:** `<absolute path>`

## Role split

| Agent | Role |
|-------|------|
| G0 Grok | Operator (CLI, skills, graph build, notice) |
| A0 Claude | Consumer (`/graphify`, graph-first search) |
| C0 Codex | Consumer (`$graphify`, graph-first search) |

## Completed by G0

- [ ] `graphify` on PATH (PyPI `graphifyy`)
- [ ] `graphify claude install --project`
- [ ] `graphify codex install --project`
- [ ] `graphify install --project --platform agents`
- [ ] Codex `multi_agent = true` (if applicable)
- [ ] `.graphifyignore` present
- [ ] `graphify-out/GRAPH_REPORT.md` present
- [ ] `graphify-out/graph.json` present
- [ ] Graphify section in `AGENTS.md`
- [ ] Hooks: <installed | skipped>

## Paths

| Artifact | Path |
|----------|------|
| Report | `<root>/graphify-out/GRAPH_REPORT.md` |
| Graph | `<root>/graphify-out/graph.json` |
| Claude skill | `<root>/.claude/skills/graphify/SKILL.md` |
| Agents skill | `<root>/.agents/skills/graphify/SKILL.md` |
| This notice | `<root>/GRAPHIFY_ADOPT_NOTICE.md` |

## Standing law (Claude + Codex)

1. Graph report first.  
2. Then query / path / explain.  
3. Open only named files.  
4. Grep is fallback after graph miss.  
5. Do not ingest whole `graph.json`.  
6. No secrets.

## Invoke

- Claude: `/graphify .`
- Codex: `$graphify .`
- Grok: shell `graphify` for operator tasks only — not a native skill session

## Smoke proof (G0)

```
which graphify
# query one-liner:
<result>
```

Owner next: paste `02_CLAUDE_ADOPT.txt` → A0; paste `03_CODEX_ADOPT.txt` → C0.

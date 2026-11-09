# G0 Operator procedure (Graphify for Claude + Codex)

You are not the Graphify runtime for chats. You are the host operator.

## 0. Role boundary

| Do | Do not |
|----|--------|
| Install `graphifyy`, run `graphify` CLI | Pretend `/graphify` is a Grok slash command |
| Register Claude + Codex + agents-spec skills | Register a non-existent Grok Graphify platform |
| Build `graphify-out/` and write adopt notice | Restart A0/C0 or clear their context |
| Fix PATH, hooks, AGENTS.md merge | Expand into unrelated infra |

## 1. Repo root

```bash
pwd
git rev-parse --show-toplevel 2>/dev/null || true
```

Prefer the shared repo root Agentastic worktrees are cut from, so skills committed once are visible to peers.

## 2. CLI install

```bash
python3 --version   # need >= 3.10
command -v graphify || uv tool install graphifyy
command -v graphify || pipx install graphifyy
uv tool update-shell 2>/dev/null || true
hash -r
command -v graphify
graphify --help
```

Wrong: `pip install graphify` (one y). Correct package: **graphifyy**.

## 3. Skills for consumers only

```bash
graphify install --project --platform agents
graphify claude install --project
graphify codex install --project
```

Expected (commit these when Owner allows):

- `.agents/skills/graphify/SKILL.md` — generic / Agentastic discovery
- `.claude/skills/graphify/SKILL.md` — Claude
- Claude/Codex always-on text via `CLAUDE.md` / `AGENTS.md` as Graphify writes
- Codex hooks file if created (may be no-op on Desktop; still install)

**Grok:** no platform install line. Optional: you may read `.agents/skills/graphify/SKILL.md` for operator awareness only.

## 4. Codex host config

Edit `~/.codex/config.toml` — merge into existing `[features]`:

```toml
[features]
multi_agent = true
```

Required for Codex parallel extraction. Do not duplicate section headers.

## 5. Secrets ignore

Copy `06_GRAPHIFYIGNORE_TEMPLATE` → `.graphifyignore` (merge if present).

Must exclude: `.env*`, `*.pem`, `*.key`, SSH priv keys, `priv_validator_key.json`, mnemonics, `node_modules`, build artifacts, `graphify-out/cache`, `cost.json`.

## 6. Build graph

```bash
graphify .
test -f graphify-out/GRAPH_REPORT.md
test -f graphify-out/graph.json
```

Stale later: `graphify . --update`  
Corrupt / major rename: `graphify . --force` only with care.

## 7. Hooks

```bash
graphify hook install
graphify hook status
```

Helps multi-worktree Agentastic avoid `graph.json` fights.

## 8. AGENTS.md

Merge `05_AGENTS_MD_SECTION.md`. Preserve existing Owner rules. State clearly that Grok is operator, Claude/Codex are graph clients.

## 9. Referential notice (required)

Write **`GRAPHIFY_ADOPT_NOTICE.md`** at repo root from `04_REFERENTIAL_NOTICE_TEMPLATE.md` with real paths, time, and smoke proof.

This is the only authorization surface Claude/Codex need mid-session — they do not re-run host install.

## 10. Self-test

```bash
bash 07_SELF_TEST.sh
# or:
command -v graphify
test -f graphify-out/GRAPH_REPORT.md
test -f GRAPHIFY_ADOPT_NOTICE.md
graphify query "what is the main entrypoint of this repository" || true
```

## 11. Owner handoff

Report:

1. `which graphify`
2. Absolute path to `GRAPHIFY_ADOPT_NOTICE.md`
3. Absolute path to `graphify-out/GRAPH_REPORT.md`
4. Skills paths created
5. Exact next Owner actions: paste `02_CLAUDE_ADOPT.txt` → A0; paste `03_CODEX_ADOPT.txt` → C0

Return to prior G0 work. Do not idle-loop on Graphify.

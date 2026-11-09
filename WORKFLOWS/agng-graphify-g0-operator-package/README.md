# AGNG Graphify — G0 Operator Package

**Graphify is not a native Grok skill.**  
**G0 (Grok) is the operator.**  
**A0 (Claude Code) and C0 (Codex) are the consumers.**

No session restarts. Precious context on Claude/Codex is preserved.

## Roles

| Agent | Role | Graphify platform skill? |
|-------|------|---------------------------|
| **G0 Grok** | Operator: install CLI, register skills, build graph, write notice, fix PATH/hooks | **No** — uses shell CLI only as operator tooling |
| **A0 Claude** | Consumer: adopt graph-first via notice + `/graphify` | Yes — `graphify claude install --project` |
| **C0 Codex** | Consumer: adopt graph-first via notice + `$graphify` | Yes — `graphify codex install --project` |

## Why G0 operates

Claude/Codex mid-session often cannot (or should not) self-authorize host installs, global config edits, or skill registration without conflict. G0 performs those host-side steps once. Peers only change **search behavior** in-session.

## Owner steps

1. Unzip beside/inside the Agentastic repo.
2. In the **live G0 session**, paste `00_G0_OPERATOR_PROMPT.txt`.
3. Wait for G0 to report: CLI up, skills registered, graph built, `GRAPHIFY_ADOPT_NOTICE.md` written.
4. Paste `02_CLAUDE_ADOPT.txt` into **live A0** (Claude).
5. Paste `03_CODEX_ADOPT.txt` into **live C0** (Codex).
6. Do not restart sessions.

## Package files

| File | Audience |
|------|----------|
| `00_G0_OPERATOR_PROMPT.txt` | Grok only |
| `01_G0_OPERATOR_PROCEDURE.md` | Grok only |
| `02_CLAUDE_ADOPT.txt` | Claude live session |
| `03_CODEX_ADOPT.txt` | Codex live session |
| `04_REFERENTIAL_NOTICE_TEMPLATE.md` | G0 fills → repo `GRAPHIFY_ADOPT_NOTICE.md` |
| `05_AGENTS_MD_SECTION.md` | G0 merges into `AGENTS.md` |
| `06_GRAPHIFYIGNORE_TEMPLATE` | G0 copies to `.graphifyignore` |
| `07_SELF_TEST.sh` | G0 runs |
| `08_QUICK_COMMANDS.md` | Cheat sheet |

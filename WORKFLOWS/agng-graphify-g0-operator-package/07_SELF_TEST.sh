#!/usr/bin/env bash
set -euo pipefail
echo "== operator CLI =="
command -v graphify
echo "== consumer artifacts =="
test -f graphify-out/GRAPH_REPORT.md && echo OK_REPORT
test -f GRAPHIFY_ADOPT_NOTICE.md && echo OK_NOTICE || echo "MISSING notice — G0 must write GRAPHIFY_ADOPT_NOTICE.md"
test -f .agents/skills/graphify/SKILL.md && echo OK_AGENTS_SKILL || echo "MISSING .agents skill"
test -f .claude/skills/graphify/SKILL.md && echo OK_CLAUDE_SKILL || echo "MISSING .claude skill (may appear after claude install)"
echo "== query =="
graphify query "what is the main entrypoint of this repository" || true
echo "SELF_TEST done."

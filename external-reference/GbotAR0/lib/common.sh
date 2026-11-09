#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck disable=SC1091
[[ -f "$ROOT/config/defaults.env" ]] && source "$ROOT/config/defaults.env"
# This checkout is home. A Mini /Users path in defaults.env must not win on box.
GBOTAR0_HOME="$ROOT"
export GBOTAR0_HOME
WT="${GBOTAR0_WORKTREE:-/Users/edgardelacruz/Desktop/openai-codex-execution-prompt-ag-ng-2}"
log() { printf '[GbotAR0] %s\n' "$*"; }
die() { printf '[GbotAR0] ERROR: %s\n' "$*" >&2; exit 1; }
need_wt() { [[ -d "$WT" ]] || die "worktree missing: $WT"; }

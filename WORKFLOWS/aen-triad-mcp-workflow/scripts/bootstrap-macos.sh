#!/bin/zsh
set -euo pipefail

SCRIPT_DIR="${0:A:h}"
PACKAGE_DIR="${SCRIPT_DIR:h}"

if [[ "$(uname -s)" != "Darwin" ]]; then
  print -u2 "This bootstrap is restricted to macOS."
  exit 64
fi

if ! command -v node >/dev/null 2>&1; then
  print -u2 "Node.js 22.13 or newer is required."
  exit 69
fi

NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
if (( NODE_MAJOR < 22 )); then
  print -u2 "Node.js 22.13 or newer is required; found $(node --version)."
  exit 69
fi

cd "$PACKAGE_DIR"
npm ci --ignore-scripts
npm test
node src/cli.js audit
node src/cli.js plan

if [[ "${1:-}" == "--apply" ]]; then
  print "Review completed. Type INSTALL_AEN_TRIAD to register the additive MCP server in all three roots:"
  read -r CONFIRMATION
  if [[ "$CONFIRMATION" != "INSTALL_AEN_TRIAD" ]]; then
    print -u2 "Confirmation did not match; no provider configuration was changed."
    exit 65
  fi
  node src/cli.js install --apply --confirm INSTALL_AEN_TRIAD
else
  print "Dry run complete. Re-run: scripts/bootstrap-macos.sh --apply"
fi

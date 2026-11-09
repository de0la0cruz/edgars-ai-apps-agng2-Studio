#!/bin/sh
set -eu

PACKAGE_DIR="/usr/local/libexec/agng-owner-mobile-executive-bridge-v2.0.1"
WORKTREE="/Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2"
NODE_BIN="$PACKAGE_DIR/runtime/node"
if [ ! -x "$NODE_BIN" ]; then
  printf '%s\n' '{"terminal":"FACTUAL_PREREQUISITE_UNAVAILABLE","error":"NODE_BINARY_UNAVAILABLE"}'
  exit 1
fi

exec /usr/bin/env -i \
  HOME="/var/db/agng-owner-mobile-bridge/home" \
  USER="_agngmobile" \
  LOGNAME="_agngmobile" \
  PATH="/usr/bin:/bin:/usr/sbin:/sbin" \
  SSH_ORIGINAL_COMMAND="${SSH_ORIGINAL_COMMAND:-}" \
  "$NODE_BIN" "$PACKAGE_DIR/src/cli.mjs" ssh-gateway

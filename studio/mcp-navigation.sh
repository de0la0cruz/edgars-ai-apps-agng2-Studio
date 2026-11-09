#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
cd "$ROOT"
exec node "$ROOT/WORKFLOWS/agng-navigation-index-v1.0.0/mcp-server.mjs"

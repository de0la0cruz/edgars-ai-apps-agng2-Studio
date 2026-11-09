#!/bin/sh
set -eu

if [ "${SSH_ORIGINAL_COMMAND:-}" != "agng-sector11-receive" ]; then
  printf '%s\n' '{"state":"FORCED_COMMAND_REJECTED"}' >&2
  exit 64
fi

: "${AGNG_SECTOR11_NODE:?AGNG_SECTOR11_NODE is required}"
: "${AGNG_SECTOR11_CLI:?AGNG_SECTOR11_CLI is required}"
: "${AGNG_SECTOR11_TOPOLOGY:?AGNG_SECTOR11_TOPOLOGY is required}"
: "${AGNG_SECTOR11_TRUST:?AGNG_SECTOR11_TRUST is required}"
: "${AGNG_SECTOR11_RUNTIME:?AGNG_SECTOR11_RUNTIME is required}"

exec "$AGNG_SECTOR11_NODE" "$AGNG_SECTOR11_CLI" receive-stdin \
  --topology "$AGNG_SECTOR11_TOPOLOGY" \
  --trust "$AGNG_SECTOR11_TRUST" \
  --runtime "$AGNG_SECTOR11_RUNTIME"

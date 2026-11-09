#!/bin/bash
set -euo pipefail
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
cd "$ROOT"
python3 studio/verify-package.py
node -e 'const [a,b]=process.versions.node.split(".").map(Number); if(a!==24||b<18){console.error("Requires Node >=24.18.0 <25");process.exit(2)}'
test "$(pnpm --version)" = '11.20.0' || { echo 'Install the package.json pin: pnpm11.20.0' >&2; exit 2; }
docker info >/dev/null
python3 studio/prepare-mock-env.py
set -a
. ./.env
set +a
test "$MOCK_EXTERNAL_SERVICES" = true
test "$CLOUD_BRIDGE_ENABLED" = false
pnpm install --frozen-lockfile
docker compose -p agng2-studio -f docker-compose.yml -f studio/compose.studio.yml up -d --wait
pnpm db:migrate
pnpm terminology:install
pnpm db:seed
pnpm knowledge:verify
pnpm --filter @agng/worker dev &
worker_pid=$!
cleanup() { kill "$worker_pid" 2>/dev/null || true; wait "$worker_pid" 2>/dev/null || true; }
trap cleanup EXIT
trap 'exit 130' INT TERM
pnpm --filter @agng/web exec next dev --hostname 127.0.0.1 --port 3000

#!/usr/bin/env bash
# Offline, deterministic workspace and review evidence gate.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
printf 'Milestone 6.20 workspace and review validation\nRevision: '; git rev-parse HEAD
printf 'Expected provider turns: 0; maximum paid requests: 0\n'
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo 'FAIL: tracked changes; run against the exact validation commit.'
  exit 1
fi
export GOMAXPROCS="${GOMAXPROCS:-4}" VITE_AO_TEAMS=on CI=1
echo '=== Repository authority, workspace integrity and bounded review ==='
(
  cd backend
  export GOCACHE="$(go env GOCACHE)" GOMODCACHE="$(go env GOMODCACHE)"
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/ao-m620.XXXXXXXX")"
  trap 'rm -rf -- "$tmp"' EXIT
  export HOME="$tmp/home" XDG_CONFIG_HOME="$tmp/config" XDG_DATA_HOME="$tmp/data"
  mkdir -p "$HOME" "$XDG_CONFIG_HOME" "$XDG_DATA_HOME"
  go test -v -count=1 ./internal/service/apiproviders -run '^TestRepository'
)
echo '=== Shared native diff rendering and authenticated receipt presentation ==='
npm --prefix frontend test -- --maxWorkers=2 \
  src/renderer/lib/api-repository.test.ts \
  src/renderer/components/ProjectTeamChat.test.tsx \
  src/renderer/components/chat/ChatTimelineItems.test.tsx \
  src/renderer/design-system-guard.test.ts
echo '=== Inherited acceptance, API generation, typechecks and browser ==='
bash scripts/validate-m6.19b.sh
echo 'M6.20 VALIDATION PASS (offline/mock only; 0 paid requests)'

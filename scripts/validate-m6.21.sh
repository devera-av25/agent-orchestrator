#!/usr/bin/env bash
# Native collaboration acceptance with fake providers; no live native/API calls.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
printf 'Milestone 6.21 intelligent orchestration validation\nRevision: '; git rev-parse HEAD
printf 'Expected provider turns: 0 live; maximum paid requests: 0\n'
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo 'FAIL: tracked changes; run against the exact validation commit.'
  exit 1
fi
export GOMAXPROCS="${GOMAXPROCS:-4}" VITE_AO_TEAMS=on CI=1
echo '=== Native bounded collaboration, stage evidence and fail-closed synthesis ==='
(
  cd backend
  export GOCACHE="$(go env GOCACHE)" GOMODCACHE="$(go env GOMODCACHE)"
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/ao-m621.XXXXXXXX")"
  trap 'rm -rf -- "$tmp"' EXIT
  export HOME="$tmp/home" XDG_CONFIG_HOME="$tmp/config" XDG_DATA_HOME="$tmp/data"
  mkdir -p "$HOME" "$XDG_CONFIG_HOME" "$XDG_DATA_HOME"
  go test -v -count=1 ./internal/service/chat -run '^TestTeam(Workflow|SharedContext)'
)
echo '=== Local routing, role ambiguity, workflow initialization and stage projection ==='
npm --prefix frontend test -- --maxWorkers=2 \
 src/renderer/lib/workforce-routing.test.ts \
 src/renderer/lib/team-workflow-initialization.test.ts \
 src/renderer/components/ProjectTeamWorkflow.test.tsx \
 src/renderer/components/ProjectTeamChat.test.tsx \
 src/renderer/design-system-guard.test.ts
echo '=== Inherited acceptance (workspace integrity, API contract, typechecks, browser) ==='
bash scripts/validate-m6.20.sh
echo 'M6.21 VALIDATION PASS (offline/mock only; 0 paid requests)'

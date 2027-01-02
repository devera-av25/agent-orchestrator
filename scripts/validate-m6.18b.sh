#!/usr/bin/env bash
# Offline handoff acceptance; includes all 6.18A/6.17 checks.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
printf 'Milestone 6.18B daemon continuity validation\nRevision: '; git rev-parse HEAD
printf 'Expected provider turns: 0; maximum paid requests: 0\n'
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo 'FAIL: tracked changes; run against the exact validation commit.'
  exit 1
fi
export GOMAXPROCS="${GOMAXPROCS:-4}"
export AO_DATA_DIR="$(mktemp -d "${TMPDIR:-/tmp}/ao-m618b.XXXXXXXX")"
trap 'rm -rf -- "$AO_DATA_DIR"' EXIT
echo '=== Daemon-owned continuity, source scoping, idempotency and HTTP refusal ==='
(
  cd backend
  export GOCACHE="$(go env GOCACHE)" GOMODCACHE="$(go env GOMODCACHE)"
  export HOME="$AO_DATA_DIR/home" XDG_CONFIG_HOME="$AO_DATA_DIR/config" XDG_DATA_HOME="$AO_DATA_DIR/xdg-data"
  mkdir -p "$HOME" "$XDG_CONFIG_HOME" "$XDG_DATA_HOME"
  go test -v -count=1 ./internal/teamidentity -run '^TestContinuityReferenceAndBounds$'
  go test -v -count=1 ./internal/service/chat -run '^Test(NativeContinuityExcludesMixedAndUnsettledTurns|TeamContinuityNativeDispatch)$'
  go test -v -count=1 ./internal/httpd/controllers -run '^TestTeamContinuityHTTPError$'
)
# The inherited gate runs the new direct-provider tests as part of the full adapter package.
bash scripts/validate-m6.18.sh
echo 'M6.18B VALIDATION PASS (offline/mock only; 0 paid requests)'

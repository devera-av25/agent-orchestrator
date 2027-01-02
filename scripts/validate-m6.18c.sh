#!/usr/bin/env bash
# Cross-transport admission acceptance, including the inherited offline gates.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
printf 'Milestone 6.18C cross-transport admission validation\nRevision: '; git rev-parse HEAD
printf 'Expected provider turns: 0; maximum paid requests: 0\n'
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo 'FAIL: tracked changes; run against the exact validation commit.'
  exit 1
fi
export GOMAXPROCS="${GOMAXPROCS:-4}"
export AO_DATA_DIR="$(mktemp -d "${TMPDIR:-/tmp}/ao-m618c.XXXXXXXX")"
trap 'rm -rf -- "$AO_DATA_DIR"' EXIT
echo '=== Shared admission gate, cross-transport ownership, native queue and HTTP refusal ==='
(
  cd backend
  export GOCACHE="$(go env GOCACHE)" GOMODCACHE="$(go env GOMODCACHE)"
  export HOME="$AO_DATA_DIR/home" XDG_CONFIG_HOME="$AO_DATA_DIR/config" XDG_DATA_HOME="$AO_DATA_DIR/xdg-data"
  mkdir -p "$HOME" "$XDG_CONFIG_HOME" "$XDG_DATA_HOME"
  go test -v -count=1 ./internal/teamidentity -run '^TestAdmissionScopeAndCancellation$'
  go test -v -count=1 ./internal/service/apiproviders -run '^TestDirectLifecycleSerializesProjectMemberAndReplaysReceipt$'
  go test -v -count=1 ./internal/service/chat -run '^Test(TeamMessageNativeReceipt|TeamContinuityNativeDispatch)$'
  go test -v -count=1 ./internal/httpd/controllers -run '^TestTeamTransportAdmissionHTTPError$'
)
bash scripts/validate-m6.18b.sh
echo 'M6.18C VALIDATION PASS (offline/mock only; 0 paid requests)'

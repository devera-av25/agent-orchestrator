#!/usr/bin/env bash
# Offline acceptance for 6.18A, including all preceding 6.17 checks.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
printf 'Milestone 6.18A receipt lifecycle validation\nRevision: '; git rev-parse HEAD
printf 'Expected provider turns: 0; maximum paid requests: 0\n'
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo 'FAIL: tracked changes; run against the exact validation commit.'
  exit 1
fi
export GOMAXPROCS="${GOMAXPROCS:-4}"
export AO_DATA_DIR="$(mktemp -d "${TMPDIR:-/tmp}/ao-m618.XXXXXXXX")"
trap 'rm -rf -- "$AO_DATA_DIR"' EXIT
echo '=== Native receipt, queue and workflow parity; direct busy HTTP error ==='
(
  cd backend
  export GOCACHE="$(go env GOCACHE)" GOMODCACHE="$(go env GOMODCACHE)"
  export HOME="$AO_DATA_DIR/home" XDG_CONFIG_HOME="$AO_DATA_DIR/config" XDG_DATA_HOME="$AO_DATA_DIR/xdg-data"
  mkdir -p "$HOME" "$XDG_CONFIG_HOME" "$XDG_DATA_HOME"
  go test -v -count=1 ./internal/service/chat -run 'Test(TeamMessageNativeReceipt|TeamWorkflow.*NativeTurns|SendWhileHibernatedReturnsBeforeWakeAndDrainsQueue|SendAfterRecoveredHibernationDrainsQueueOnce)'
  go test -v -count=1 ./internal/httpd/controllers -run '^TestAPIProviderBusyError$'
)
# This includes new direct lifecycle tests, exact dependencies/contract,
# full typechecks, renderer regressions, Playwright, docs and clean tree.
bash scripts/validate-m6.17.sh
echo 'M6.18A VALIDATION PASS (offline/mock only; 0 paid requests)'

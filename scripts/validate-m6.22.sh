#!/usr/bin/env bash
# Team workspace usability acceptance; no live native provider or paid API calls.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
printf 'Milestone 6.22 team workspace usability validation\nRevision: '; git rev-parse HEAD
printf 'Expected provider turns: 0 live; maximum paid requests: 0\n'
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo 'FAIL: tracked changes; run against the exact validation commit.'
  exit 1
fi
export GOMAXPROCS="${GOMAXPROCS:-4}" VITE_AO_TEAMS=on CI=1
echo '=== Frontloaded TypeScript validation ==='
npm --prefix frontend run typecheck
npm --prefix frontend run typecheck:e2e
echo '=== Team workspace usability and inherited acceptance ==='
bash scripts/validate-m6.21.sh
echo 'M6.22 VALIDATION PASS (offline/mock only; 0 paid requests)'

#!/usr/bin/env bash
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
printf 'Milestone 6.19B usage dashboard validation\nRevision: '; git rev-parse HEAD
printf 'Expected provider turns: 0; maximum paid requests: 0\n'
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo 'FAIL: tracked changes; run against the exact validation commit.'
  exit 1
fi
export GOMAXPROCS="${GOMAXPROCS:-4}"
export VITE_AO_TEAMS=on
export CI=1
echo '=== Direct API usage projection and team usage panel ==='
npm --prefix frontend test -- --maxWorkers=2 \
  src/renderer/lib/usage-report.test.ts \
  src/renderer/components/ProjectTeamChat.test.tsx \
  src/renderer/design-system-guard.test.ts
echo '=== Inherited acceptance including browser navigation and usage ==='
bash scripts/validate-m6.19a.sh
echo 'M6.19B VALIDATION PASS (offline/mock only; 0 paid requests)'

#!/usr/bin/env bash
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
if [[ $# -gt 1 || ( $# -eq 1 && "$1" != "--allow-live" ) ]]; then
  printf '%s\n' 'Usage: bash scripts/recheck-m6.23-sandbox-live.sh [--allow-live]' >&2
  exit 2
fi
if [[ "$(uname -s)" != Darwin ]]; then
  echo 'Run the targeted macOS acceptance on the Mac.'
  exit 2
fi
if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
  echo 'Tracked checkout must be clean.'
  exit 1
fi
umask 077
mkdir -p "$HOME/Downloads"
sandbox_log="$HOME/Downloads/ao-m6.23-sandbox-retry.log"
live_log="$HOME/Downloads/ao-m6.23-live-validation.log"
{
  printf 'M6.23 targeted sandbox regression\nRevision: '
  git rev-parse HEAD
  printf 'Expected live requests in this stage: 0\n'
  (cd backend && go test -count=1 -v ./internal/service/apiproviders)
} 2>&1 | tee "$sandbox_log"
sandbox=BLOCKED
if grep -q '^--- PASS: TestRepositorySandboxPython (' "$sandbox_log"; then
  sandbox=PASS
elif ! grep -q '^--- SKIP: TestRepositorySandboxPython (' "$sandbox_log"; then
  echo 'Sandbox result missing; stop before live testing.'
  exit 1
fi
printf 'Python sandbox: %s\n' "$sandbox" | tee -a "$sandbox_log"
if [[ $# -eq 1 ]]; then
  if [[ "$sandbox" != PASS ]]; then
    echo 'Sandbox unavailable: only the independently isolated text-only live fixture may proceed. No repository execution; release remains blocked.'
  fi
  unset DEEPSEEK_API_KEY
  python3 -B scripts/fork-api-provider-acceptance.py --live-only --allow-live 2>&1 | tee "$live_log"
else
  echo 'Live acceptance not requested.'
fi
if [[ "$sandbox" != PASS ]]; then
  echo 'M6.23 remains incomplete: Python sandbox did not pass.'
  exit 2
fi
echo 'Targeted sandbox recheck passed.'

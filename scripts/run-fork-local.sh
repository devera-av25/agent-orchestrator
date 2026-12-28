#!/usr/bin/env bash
# Launch this fork using a persistent, private development profile.
set -euo pipefail
umask 077
repo="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
if [[ -z "${HOME:-}" || "$HOME" == /tmp/* || "$HOME" == /private/tmp/* ]]; then
  echo "Run from your normal user Terminal, not a temporary HOME." >&2
  exit 1
fi
root="$HOME/.ao/dev/fork-local"
for dir in "$HOME/.ao" "$HOME/.ao/dev" "$root" "$root/data" "$root/electron"; do
  if [[ -L "$dir" || ( -e "$dir" && ! -d "$dir" ) ]]; then
    echo "Unexpected profile path: $dir; refusing to follow it." >&2
    exit 1
  fi
  mkdir -p "$dir"
  if [[ ! -O "$dir" ]]; then
    echo "Profile path belongs to another user: $dir" >&2
    exit 1
  fi
done
chmod 700 "$root" "$root/data" "$root/electron"
if [[ -L "$root/running.json" ]]; then
  echo "Refusing a symlinked run file." >&2
  exit 1
fi
export AO_DATA_DIR="$root/data"
export AO_RUN_FILE="$root/running.json"
export AO_DEV_ELECTRON_DIR="$root/electron"
export AO_PORT=3579
node "$repo/scripts/fork-local-preflight.mjs" "$root" "$AO_PORT"
# Reuse native Codex account credentials. Do not inherit an explicit API key or
# alternate endpoint for the launched app. The native Codex account must still
# be verified in its own UI; this is not a billing guarantee.
unset OPENAI_API_KEY OPENAI_BASE_URL ANTHROPIC_API_KEY ANTHROPIC_BASE_URL ANTHROPIC_AUTH_TOKEN
echo "Local profile: $root"
echo "Verify native Codex uses your ChatGPT subscription before sending."
cd "$repo/frontend"
exec npm run dev

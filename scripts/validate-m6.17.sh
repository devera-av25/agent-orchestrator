#!/usr/bin/env bash
# Offline regression gate. No provider sign-in, live inference, production
# daemon, project mutations, or credentials. Browser fixtures intercept APIs.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
printf 'Milestone 6.17 validation\nRevision: '; git rev-parse HEAD
git status --short
printf 'Expected provider turns: 0; maximum paid requests: 0\n'
go version
node --version
npm --version
export GOMAXPROCS="${GOMAXPROCS:-4}"
export VITE_AO_TEAMS=on
# Fail if the browser runs against an already-active worktree.
export CI=1
export AO_E2E_PORT="${AO_E2E_PORT:-5187}"
export AO_SMOKE_BUILT=0
export AO_PERF_PRODUCTION=0
export AO_DATA_DIR="$(mktemp -d "${TMPDIR:-/tmp}/ao-m617.XXXXXXXX")"
trap 'rm -rf -- "$AO_DATA_DIR"' EXIT
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo 'FAIL: tracked changes; run against the exact validation commit.'
  exit 1
fi
echo '=== Dependency preflight ==='
node <<'NODE'
for (const [root, name] of [[".", "openapi-typescript"], ["frontend", "electron-updater"]]) {
  const lock = require(process.cwd()+"/"+root+"/package-lock.json");
  const want = lock.packages["node_modules/"+name].version;
  let actual;
  try { actual = require(process.cwd()+"/"+root+"/node_modules/"+name+"/package.json").version; }
  catch { console.error("Missing dependency: "+name+"; install the exact lockfile in "+root); process.exit(1); }
  if (actual !== want) {console.error(name+": installed="+actual+" expected="+want+"; run npm ci in "+root);process.exit(1);}
}
NODE
echo '=== Backend: shared catalog routing, direct API, authentication and native choices ==='
(
  cd backend
  # Keep native fixture configuration out of the real home; retain the existing Go caches.
  export GOCACHE="$(go env GOCACHE)" GOMODCACHE="$(go env GOMODCACHE)"
  export HOME="$AO_DATA_DIR/home" XDG_CONFIG_HOME="$AO_DATA_DIR/config" XDG_DATA_HOME="$AO_DATA_DIR/xdg-data"
  mkdir -p "$HOME" "$XDG_CONFIG_HOME" "$XDG_DATA_HOME"
  go test -v -count=1 ./internal/service/executionpolicy ./internal/service/apiproviders ./internal/providerkeys
  go test -v -count=1 ./internal/service/agentauth -run 'Test(ProviderKeysList|SaveProviderKey|RemoveProviderKey|EnvironmentLoginReusesSavedKey|HarnessPanelClaimsItsKey|FailedSaveNeverLeavesAnUntrackedDeviceKey|DeepSeekHarnessKey)'
  go test -v -count=1 ./internal/httpd/controllers -run 'Test(ExecutionPolicy|ExecutionRoute|APIProviderRegistry|WorkforcePersistent|ProviderKeyRoutes|ConfigOptionsRoute|CodexAccountRoutes|ProviderSwitchChecksEffort)'
)
echo '=== Generated API contract ==='
npm run api
git diff --exit-code -- backend/internal/httpd/apispec/openapi.yaml frontend/src/api/schema.ts
echo '=== Renderer typechecks ==='
npm --prefix frontend run typecheck
npm --prefix frontend run typecheck:e2e
echo '=== Focused renderer regressions (mock provider I/O) ==='
npm --prefix frontend test -- --maxWorkers=2 \
  src/renderer/lib/execution-policy-daemon.test.ts \
  src/renderer/lib/execution-routing.test.ts \
  src/renderer/lib/execution-routing-acp.test.ts \
  src/renderer/lib/team-workflow-initialization.test.ts \
  src/renderer/lib/workforce-routing.test.ts \
  src/renderer/lib/team-continuity.test.ts \
  src/renderer/components/GlobalWorkforce.test.tsx \
  src/renderer/components/ProjectTeamChat.test.tsx \
  src/renderer/components/ProjectTeamWorkflow.test.tsx
echo '=== Browser fixture: navigation and daemon-backed policy ==='
(cd frontend && npm run test:e2e -- project-team-navigation.spec.ts --workers=1 --retries=0)
echo '=== Documentation links and clean tree ==='
node scripts/check-doc-links.mjs
git diff --check
git diff --exit-code
echo 'M6.17 VALIDATION PASS (offline/mock only; 0 paid requests)'

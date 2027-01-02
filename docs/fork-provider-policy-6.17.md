# Milestone 6.17 — provider and execution policy validation candidate

Base: the published 6.16 integration branch at
`82af368225125f914301ce150864374ee5fd3d21`. Candidate branch:
`integration/m6.17-provider-policy`. The existing feature branch is not
modified or promoted by this candidate.

## Scope

- Reuse the native agent account inventory and live Codex/ACP model and
  reasoning controls. Display configured direct API accounts in the same
  provider availability panel, clearly separated as metered or unavailable.
- Move team execution policy resolution to two local daemon endpoints:
  `POST /api/v1/settings/execution-policy` resolves or edits revisioned
  locks and `POST /api/v1/settings/execution-route` selects model and
  reasoning from the observed native catalog. The existing native settings
  and config-option endpoints still apply and verify the selected route.
  Route selection does not start a native turn, execute a provider request,
  or access provider secrets. Local JS ranking remains a preview/handoff
  heuristic, not the final native model/effort selection.
- Workforce → global identity → project identity → message. Resolve provider,
  model and effort independently; explicit Dynamic clears just that field,
  Inherit leaves it unchanged. A conflicting provider/model lock is refused
  at dispatch. V1 whole-scope locks migrate with their original Dynamic
  semantics; V2 null values remain explicit Dynamic. Reads without a legacy
  entry do not claim an empty scope; an intentional reset does.
- Persist in the existing permanent daemon data directory, in the private
  `team-execution-policy.json` (0600 atomic replacement). Scope revision
  checks prevent lost updates. Existing local storage remains a migration
  source and preview cache. The current daemon result is authoritative for
  sends and workflow initialization; rejected or unavailable routes fail closed.
- Keep native subscription selection separate from the explicit metered API
  mode. Preserve conventional DeepSeek HTTPS compatibility, budget checks,
  bounded repository capabilities and request receipts. Direct discovery
  ignores a provider-controlled model ID that echoes its credential; direct
  API keys remain private and never enter execution policy data.

## Validation

Run `bash scripts/validate-m6.17.sh` from the candidate checkout. The
script uses the existing Go/Vitest/Playwright fixtures, a temporary data
directory and a dedicated browser port; it expects existing repository
dependencies and installed Playwright Chromium. It stops at the first
failure. Scope: policy precedence, migration and restart, concurrency,
negative local-only authorization, direct API discovery/authentication and
credential redaction, native catalog/effort compatibility, no paid fallback,
generated contract, typechecks, renderer regressions, browser navigation
and stale renderer lock recovery. No live credential or paid provider request
is permitted. Expected live model turns: 0; maximum paid requests: 0.

Cloud focused checks: the policy and direct API service packages passed;
22 selected top-level Go tests passed (plus their table subtests); all 72
renderer tests in nine selected files passed. The generated API contract
and documentation links were checked. Playwright discovered the browser
fixture but Chromium is not installed in the execution environment. Full
renderer typechecks and actual browser execution remain local gates. The
cloud cached frontend uses electron-updater 6.8.9 rather than the pinned
6.8.12; a narrowed check reported existing updater type mismatches and
missing ambient declarations, not a passing full typecheck. Use the exact
lockfile dependencies on the validation machine.

Local Mac validation of candidate `14485525`: the dependency preflight,
31 top-level Go tests (plus 10 subtests), generated API contract, both full
TypeScript checks and all 72 renderer tests passed. The browser fixture
reached Advanced but its exact label locator could not locate reasoning
effort: Playwright includes nested option text in an implicit wrapping
label. The follow-up gives the control an explicit accessible name and
asserts that Advanced is open, the policy editor is visible, and the
reasoning combobox has the daemon-provided value `high`. The browser
gate must be rerun on the follow-up commit. No inference was requested.

No branch promotion is implied by the offline candidate. An actual local
browser PASS is still required. A mock PASS is not a claim of actual native
provider inference or real credential verification.

## Boundaries / remaining 6.17 work

The candidate moves preference resolution and final native model/effort
selection to the daemon while retaining the existing native account
entitlement and session APIs. Native account ranking/handoff preview remains
in the renderer, and the direct API store uses its pre-existing metered
routing and private file format. A unified credential abstraction separating
native/direct secret storage and further convergence of native/direct
capability/route contracts require a subsequent compatibility-reviewed
increment; never migrate or expose real keys without a tested rollback.
Do not mark the overall 6.17 milestone complete solely from this candidate.

Rollback: keep 6.16 at its published SHA. The new daemon file is additive;
6.16 can continue reading the mirrored local lock values. Do not delete
the permanent profile, move production credentials or mutate active projects.


The subsequent [6.17B credential candidate](fork-provider-credentials-6.17b.md)
branches from the locally validated, published 6.17A commit
`6800dd59e477e112e0c638656107d924b2cb9706`. Its validation is separate
from promotion of the stable feature branch.

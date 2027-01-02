# Milestone 6.19B — native/direct team usage dashboard candidate

## Accepted baseline

The Mac log `ao-m6.19a-validation.log` at exact published revision
`4dab585f214d170a7e8e19739b6593b0d7f00f80` concludes with the five
6.17 through 6.19A acceptance markers. 102 top-level Go tests, 37
subtests, 76 renderer tests, both TypeScript checks, generated API
contract, one browser fixture, docs and clean tree passed. One OS sandbox
test skipped without an unsandboxed fallback. Zero paid requests.

## Dashboard

The existing project Token Usage panel now has two explicitly scoped
sections. Native usage retains the prior seven-day local usage report and
native account limits/details actions. Direct API usage consumes the
daemon's full retained project receipt ledger, not the recent chat feed.
It is deliberately labeled all recorded API receipts, not the last seven
days. Estimates are not subscription costs or confirmed bills, and the two
time windows and transport amounts are not combined.

- Direct input and output tokens come from recorded provider usage, with
  cache input included in direct input. Missing token data is unavailable
  and a partial sum is labeled with the number of incomplete receipts.
- Recorded estimated cost uses micros without hiding small nonzero amounts.
  Pending/uncertain outstanding reservations and unknown amounts appear
  separately; reservations may overlap the estimate and must not be added.
- Per-member/account/model rows group all daemon day buckets by stable IDs,
  including retired members or unavailable account names. Same-name
  accounts are still distinguished. Unknown and uncertain records are
  retained rather than represented as free or complete.
- Opening the panel from either group chat or direct messages enables the
  existing project-scoped read-only history query. Refresh requests both
  reports. A missing accounting contract or failed query shows unavailable;
  only a present zero-receipt summary shows no recorded API usage.
- No new endpoint, daemon scheduler, provider charge or storage migration.
  Existing chat history, native reports and local budget policy are retained.
  Two inherited cursor-style violations in API Provider Settings were removed
  without changing control actions.
  New copy follows the existing team-feature English fallback in all locale
  catalogs. Full translation is a separate task.

## Validation

`bash scripts/validate-m6.19b.sh` runs the usage projection and team-chat
renderer tests and the design-system guard plus the inherited 6.19A, 6.18 and 6.17 gates. The browser
fixture checks both panels, direct accounting beyond the chat feed, known
estimates, uncertainty, navigation isolation and no model or mutation
requests, and captures the dashboard. Expected live provider and paid
requests: zero. Use the exact published revision and dependency lockfiles.

This candidate completes the scoped 6.19 team accounting work; vendor
invoice reconciliation and provider-side spending caps remain outside
this boundary. Next is 6.20 native workspace, tool and review reuse.
Rollback to the validated 6.19A revision without a data migration.

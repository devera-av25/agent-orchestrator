# Milestone 6.19A — direct API accounting foundation candidate

## Accepted baseline

The Mac log `ao-m6.18c-validation.log` at exact published revision
`10feee44ca26819de0c8c8b5d331c64cf2e7682e` ended with all four
6.17/6.18A/6.18B/6.18C acceptance markers. 96 top-level Go tests,
37 subtests, 76 renderer tests, both typechecks, generated API contract,
one browser fixture, docs and clean tree passed. One optional OS sandbox
fixture skipped with no unsafe fallback. No live calls or paid requests.

## Accounting boundary

The local-only existing project API team history endpoint now returns a
daemon-generated `usage` object alongside its unchanged latest-100 receipt
feed. The summary is computed from every retained receipt in the exact
project scope (currently at most 1,500 records across the profile). It
contains all-time totals and deterministic UTC-day/member/account/model
rows. Empty day means a legacy invalid or unavailable timestamp; it remains
in all-time totals. No historical text or credentials are added to the
summary. There is no new persistent ledger or schema migration.

- One durable request receipt is counted once. Replays return that receipt;
  conflicting duplicate persisted identities within a project fail closed
  rather than double count. Equal request IDs across projects stay independent.
- Input/output tokens are provider-reported values, with Anthropic cache
  input included as before. Valid observed usage survives a response with
  no usable answer. Missing required token fields or invalid counts do not
  become successful or free requests. Partial repository round usage remains
  visible even if a later round is uncertain.
- `incompleteUsageReceipts` counts every unresolved request or missing valid
  usage. Known reported token sums can therefore be a lower bound.
- `estimatedMicros` is only the sum of known recorded estimates, calculated
  at dispatch with configured flat input/output prices, never current prices
  applied retroactively. `unknownEstimateReceipts` counts records with no
  usable recorded estimate. No vendor invoice is available.
- `outstandingReservationMicros` separately sums pending/uncertain holds
  (with unknown amounts counted separately). These holds may overlap known
  partial estimated cost; do not add them as billed spend. Completed
  receipts have no outstanding hold. Crash-orphaned pending receipts are
  projected as uncertain without another provider request.
- Optional daily budget enforcement remains provider-account scoped across
  projects, by request initiation UTC date. The budget is a local estimate
  admission guard, not a guaranteed vendor-side spending cap. No changes
  to rates, entitlements, model selection or credential handling.

This is 6.19A, the backend foundation. Native usage reporting remains
unchanged. Next, 6.19B can consume these rows in the existing team usage
panel, preserving its native seven-day projection and visibly separating
direct API estimates, partial data and reserved amounts from native
subscription usage. Global provider billing reconciliation and live
provider verification are not established by this candidate.

## Automated validation

`bash scripts/validate-m6.19a.sh` verifies the complete receipt ledger
past the feed limit, project isolation, deterministic UTC grouping,
duplicate refusal, unavailable/partial provider usage, active reservation
and terminal replay, then runs the inherited 6.18C and previous gates
including API regeneration, typechecks and browser fixture. Zero paid
requests and no production changes. Roll back to exact validated 6.18C
without changing data, after checking the profile for invalid duplicates.

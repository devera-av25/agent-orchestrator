# Milestone 6.18C — cross-transport team admission candidate

## Validated baseline

The Mac log `ao-m6.18b-validation.log` at revision
`72fa9fc10f29979246aebbb49b889dfbee25a3ca` concludes with
`M6.18B VALIDATION PASS (offline/mock only; 0 paid requests)`.
91 top-level Go tests and 37 subtests, 76 renderer tests, both TypeScript
checks, generated API contract, one browser fixture, documentation and clean
tree passed. One OS sandbox test skipped without an unsandboxed fallback.
No stable branch promotion or live-provider acceptance is implied.

## Admission boundary

- Explicit team sends on both transports share a daemon-process admission
  gate keyed by the local profile, exact project ID/root scope and durable
  team member identity. Holding one key cannot block unrelated keys.
- Exact acknowledged receipts are recovered before checking competing
  work. Direct API reserves its receipt and publishes active ownership
  under the gate, then releases the gate before provider I/O.
- Native team sends check that active direct ownership is absent before
  entering the existing native controller. The gate is held until the
  native controller has accepted/queued the send or refused it.
- Direct team sends inspect all local native worker Chat sessions bound
  to that member. Running, queued, waking, connecting or recovering
  native work blocks new direct dispatch. Unknown readiness fails closed.
  Stopped or hibernated sessions with no unsettled work do not block.
- A competing transport returns HTTP 409 `TEAM_TRANSPORT_BUSY`; unverifiable
  readiness returns HTTP 503 `TEAM_ADMISSION_UNAVAILABLE`. A refusal does
  not create a new receipt or call a provider. Native-native queue behavior
  and direct-direct busy/idempotency remain unchanged.
- Repository workflows check admission independently at each explicit
  stage. There is no replacement queue, no persistent migration, and no
  new provider, credential or paid-call permission.

## Scope and remaining limitations

This is atomic admission for explicit team dispatches within one daemon,
not a cross-process mutex or a general native session scheduler. Ordinary
native Chat sends, external providers, wake/steer/resume and other native
lifecycle commands remain on the existing upstream paths. It does not
promise exclusivity against those independent entry points. Direct API
still has no native-style queue, interrupt or resume. Crash-orphaned API
reservations remain uncertain rather than automatically re-dispatched;
an exact retry recovers the prior receipt. No project profile, worktree
or budget reset is required.

## Validation

`bash scripts/validate-m6.18c.sh` runs the shared gate, scope and cancellation
tests, direct lifecycle mock (native busy refusal before reservation;
active direct owner visible across stores; exact replay and independent
members/projects), native queue and handoff tests, and HTTP refusal
mapping, then the full inherited 6.18B/6.18A/6.17 offline acceptance.
No live model requests or paid requests. Validate the exact published
revision with the same local checkout and lockfiles; Mac typechecks and
browser checks remain required before acceptance.
Rollback to the validated 6.18B revision without migrating data.

# Milestone 6.21 — Intelligent orchestration and collaboration

Extend the existing native team workflow rather than introducing a second
scheduler. Local role recommendations remain deterministic, require explicit
start approval, prefer a unique already active matching identity, and leave
ambiguous mandatory roles unresolved. Implementation plans prefer an
architect/lead to plan, a matching developer/specialist to implement, and
an independent reviewer. Explicit unknown or multiple mentions do not
automatically route. Model/account decisions retain the existing daemon
execution policy and verified subscription constraints.

Native workflow changes:

- The daemon persists per-stage participant, harness, native turn ID,
  observed model/effort (when provided), response byte count and outcome.
  Session identity/generation and project membership are rechecked before
  dispatch, result consumption and synthesis. Live session badges are not
  evidence of a completed workflow stage.
- A sequential handoff carries a bounded, ordered extract of all prior
  results, retaining both the start and the end of oversized results.
  The extracts are not semantic summaries or new authority.
- Parallel read-only participants can complete in any order. The coordinator
  observes their results independently and stops synthesis on any failed,
  unconfirmed or blocked handoff; already dispatched native turns are not
  automatically interrupted. Final evidence remains in the approved order.
- The final review verdict is explicitly parsed from the standalone closing
  marker; missing or invalid markers are unverified. This is advisory model
  output, not proof of tests, authorization to merge, or a promotion gate.
- Existing bounded 2–6 participant workflow, single implementation stage,
  local native subscription guard and no automatic retry remain intact.
  Legacy workflow records remain readable with a limited status projection.
  Interrupted stages are not resumed automatically.
- Direct API repository workflows retain the separate 6.20 scoped execution
  and review protocol. Arbitrary cross-provider parallel edits, automatic
  merges and paid fallback are not enabled.

Run `bash scripts/validate-m6.21.sh` on the exact integration revision.
Tests use fake provider turns and include inherited acceptance/typechecks and
mock browser navigation. No real subscription or metered inference is used.

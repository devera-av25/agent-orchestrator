# Milestone 6.17C — capability-aware execution routing candidate

Base: the published, locally validated 6.17B credential commit
`b43e4a6c625dc11bc9d871282ca857611b6d3b22`.
Candidate branch: `integration/m6.17-unified-routing`. The stable feature
branch and the two previous milestone branches remain unchanged.

## Route convergence and compatibility

- Both the native daemon route endpoint and the direct API dispatcher use
  the execution-policy service's catalog/lock boundary. Model and effort
  must match the catalog exactly; dynamic selection cannot override a
  locked provider/account, model or effort. The native endpoint still
  recognizes only native providers and never dispatches metered inference.
- Direct API catalogs are projected from the persisted, credential-bound
  account registry at dispatch, never the renderer. Adapter capabilities
  depend on the actual endpoint and protocol, not a provider label or a
  model ID resembling another provider. A configured direct account named
  like a native provider is still metered and needs explicit consent.
- Keep the established native model/effort ranking and DeepSeek flash/pro
  and none/high defaults. Generic text adapters cannot acquire reasoning
  or repository tools merely from advertised or stale metadata. Neither
  the continuity context nor a repository grant's JSON header influences
  direct task ranking. They do not authorize any additional tools.
- The bounded repository capability is applied before model ranking, so
  a dynamic choice can use an eligible advertised repository model instead
  of rejecting an account because its preferred/first text model lacks
  tools. An explicitly locked incompatible model is still refused.
  Independent text-only review remains explicitly selected and cannot
  obtain repository tools. Existing repository grants, snapshots,
  isolation, limits and review checks remain authoritative.
- Metered consent, credential binding, account eligibility, output bounds,
  optional budget reservations, request identifiers, receipt persistence
  and no-automatic-retry behavior remain in the direct dispatcher. Dynamic
  account ranking still compares eligible cost estimates; no subscription
  preference can authorize paid fallback. No API schema, credential file,
  persisted policy format or production data migration is introduced.

Native account discovery, quota ranking/preview and handoff still use the
existing native account/session APIs and renderer ranking; model/effort
selection at actual native dispatch remains daemon-owned and is checked
against live native controls before sending. This increment is not a new
common account/session lifecycle or a live-provider acceptance test.

## Automated validation

Run `bash scripts/validate-m6.17.sh` in the candidate checkout with exact
lockfile dependencies and installed Playwright Chromium. In addition to
all preceding 6.17A/B regression gates, the execution-policy package
tests the native vs. metered catalog boundary, independent locks, adapter
capabilities, exact effort matching, missing consent and continuation
context. Direct API integration tests use a fake HTTP transport to verify
that an incompatible locked account/model issues no request or receipt,
that dynamic selection respects an independent effort lock, and that
repository filtering happens before ranking. Existing discovery, output
limit, budget, credential migration/rollback, idempotency and bounded
repository tests remain active, together with native authorization,
generated API contract, both TS checks, renderer and browser regression.

Expected live provider turns: 0. Maximum paid requests: 0. Fake HTTP
requests are not live inference. A cloud test pass does not replace the
isolated local Mac browser gate; no overall 6.17 promotion until that
gate and all preceding checks pass. This increment makes no changes to
credential or policy storage; rollback to 6.17B uses the same profile
format, with the 6.17B private snapshot/recovery guidance still applicable.

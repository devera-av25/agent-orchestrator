# Milestone 6.18B — daemon-authoritative continuity candidate

## 6.18A acceptance

The Mac log `ao-m6.18a-validation.log` at the exact published revision
`aa91d4f4ca2d7b80729ae7d7e8bd786d3889b557` ends with both
`M6.17 VALIDATION PASS` and `M6.18A VALIDATION PASS`.
85 top-level Go tests and 37 subtests, 75 renderer tests, generated API
contract, both TypeScript checks, one browser fixture, documentation and
clean tree passed. One OS sandbox fixture skipped without an unsafe fallback.
Zero live provider turns or paid requests. This validates the isolated
6.18A integration branch; it does not authorize a merge to the stable branch
or certify live provider operation.

## Handoff authority

The new candidate branches directly from that validated revision.
The existing team-message delivery paths are retained. Renderers now submit
a bounded source reference (native session/harness or API receipt/provider
plus channel), not fabricated or copied historical content. The existing
continuity marker is reserved. The daemon rejects extra fields, mixed source
types, invalid channels, unresolved references, client-supplied historical
excerpts, and repository-grant handoffs before a new provider dispatch.
There is no separate endpoint, scheduler or persistent schema migration.

- Native source: daemon reads durable session identity and native conversation
  snapshots. It checks local worker Chat mode, exact project/member/harness,
  live or stopped idle state, and rejects queued/running turns. It selects
  completed, non-rolled-back, non-streaming turns from that native session
  with exactly one human team message for the requested channel. Mixed,
  batched, workflow and other-session turns cannot become automatic context.
- API source: daemon uses the same project ID/root hash as direct delivery,
  exact member, provider and completed receipt ID. No private direct-message
  or repository grant history, failed/uncertain receipt, foreign receipt
  or active API scope is eligible.
- Both routes construct their own bounded historical envelope: up to four
  exchanges, at most 600 request bytes and 1,200 response bytes per exchange,
  at most 6,000 JSON suffix bytes; total prompt at most 8,000 bytes for direct
  API or 16,384 bytes for native. UTF-8 remains valid and the actual task stays
  intact. A request whose handoff cannot fit is refused.
- Receipt recovery happens before the source is checked again. The native
  idempotency hash binds the original reference-only request; the native
  durable message holds the server-projected prompt. Direct receipts retain
  the request reference and the spending estimate includes expanded context.
  Restart/unchanged retry returns the existing receipt even when the original
  source is no longer available. Changing the payload under an existing ID
  still conflicts.
- A source refusal returns HTTP 409 `TEAM_CONTINUITY_UNAVAILABLE` on both
  transports. The user may change the source/task and explicitly send again.
  Neither the source lookup nor the validation itself calls a provider.
  Existing exact replays of pre-6.18B messages are supported; new legacy
  client-supplied excerpt envelopes are intentionally refused. Use matched
  daemon/renderer revisions.

Native/API lifecycle remains split: there is not yet a common atomic
cross-transport admission lock, and this source validation is a point-in-time
check, not a lease over later native dispatch. An ordinary send without a
handoff reference is not a transfer; native queue/interrupt/resume continue
using the native services. Direct API has no native-style queue, retry,
interrupt or resume. Explicitly scoped excerpts are not a guarantee that a
model's own pre-existing native history did not contain both group and DM
content. Independent workflow stages and explicit repository grants remain
separate. Remaining 6.18 work is cross-transport admission/lifecycle parity;
no live provider turn is authorized by this candidate.

## Automated validation

`bash scripts/validate-m6.18b.sh` runs the full inherited 6.18A and 6.17
gates, plus strict reference parsing, byte and Unicode bounds, mock native
and direct dispatch, source projection/scope separation, mixed-channel and
batched-turn refusal, busy/noncompleted/foreign receipt rejection, source
unavailability after accepted delivery, unchanged replay, and HTTP error
mapping. The renderer regressions verify reference-only requests and
unchanged retries. Use the same local checkout and exact dependency lockfiles.

Expected live requests: 0. Expected paid requests: 0. No real project or
credentials needed. The Mac typechecks and browser fixture are mandatory.
Rollback to the validated 6.18A revision without a data migration; do not
delete durable receipts or reset budgets.

# Milestone 6.18A — direct receipt lifecycle and handoff safety candidate

Base: published, locally validated 6.17C commit
`616893140e1a0940b1310f86c7adc8f594c4c9dc`.
Candidate branch: `integration/m6.18-receipt-lifecycle`.

## 6.17 acceptance

The Mac log `ao-m6.17c-validation.log` reports the exact base commit, 75
top-level passing Go tests and 34 passing subtests, 72 renderer tests,
both full TypeScript checks, generated API contract, one passing
Playwright browser fixture, documentation and clean tree. One OS sandbox
test skipped without an unsandboxed fallback. Its final marker is
`M6.17 VALIDATION PASS (offline/mock only; 0 paid requests)`.
The earlier cloud typecheck and browser limitations are superseded by
this local gate. The isolated published 6.17C branch is validated;
preceding integration branches and the stable feature branch remain
unchanged. Live-provider behavior is not certified by a mock pass.

## Reuse and lifecycle boundaries

At upstream main `11502f0a110f523d76e7293fd4a5c19090987e94`, the existing
native chat queue service still owns queue editing, cancel, ordered
delivery and controller locking. The inspected direct API dispatcher
path `backend/internal/service/apiproviders/provider.go` is absent in
that upstream snapshot. Reuse the native session/queue contracts and
fixtures; do not reimplement a scheduler or import a new upstream merge
for this targeted increment.

- One live direct request per permanent profile/project/member.
  Independent project/member pairs can proceed in parallel. Requests
  submitted through separate HTTP handlers share ownership in the
  daemon, not a renderer tab or an individual Store instance.
- The durable reservation is written before claiming the active
  in-process turn and releasing the store lock to the HTTP adapter.
  A matching request identifier returns the same pending or terminal
  receipt. A changed replay conflicts; a different request for the
  busy member returns HTTP 409 `API_PROVIDER_BUSY` without a provider
  call or reservation. No direct API queue, cancellation, automatic
  retry or new resume mechanism is introduced.
- A pending reservation without a live owner (for example after daemon
  restart or failed terminal write) is projected as uncertain on
  history and unchanged-request recovery. It is not guessed to have
  completed or been free. Its stored receipt and spending reservation
  remain intact; no new requests are made to recover it. No registry
  version, credential, receipt schema or data-format migration.
- A pending response keeps the exact composer request ID, draft and
  wire text. A subsequent explicit unchanged send recovers that same
  receipt; polling history is read-only. The feed distinguishes a live
  pending request from an uncertain one, retaining cost reservations.
- Existing read-only native/API handoff UI refuses a busy source while
  constructing a handoff. The existing completed group/DM and project
  filters still apply. A renderer check is not an atomic cross-transport
  lock; daemon-owned cross-transport handoff/continuity and comprehensive
  native/API lifecycle convergence remain subsequent 6.18 work. Native
  queue/interrupt/resume retain their existing native services; direct
  API does not claim to provide equivalent controls. Workflows continue
  using deterministic stage receipts and existing bounded grants; this
  increment serializes individual direct turns, not whole multi-agent
  workflows.

## Automated validation

Run `bash scripts/validate-m6.18.sh` in the same isolated checkout with
exact lockfile dependencies and Playwright Chromium available.
It reuses the entire 6.17 gate and adds native conversation receipt,
queue recovery and team workflow parity, plus the HTTP busy response.
Direct tests simulate two stores in the same profile, live receipt
recovery, busy rejection, independent members/projects, orphaned
reservations after restart, no duplicate inference, preserved budgets
and cross-project history isolation. Renderer tests verify pending
receipt recovery and refusal of both busy handoff directions.

Expected live provider turns: 0. Maximum paid requests: 0. No production
project, data directory, credential store, provider login or live
provider request is needed. The Mac full typecheck/browser gate remains
mandatory. Native account selection and the shared execution route
contract from 6.17 are unchanged.

Rollback: use the previously validated 6.17C commit; no new persistent
receipt schema or credential migration was introduced. Do not delete
or reset reserved receipts to recover a potentially charged request.

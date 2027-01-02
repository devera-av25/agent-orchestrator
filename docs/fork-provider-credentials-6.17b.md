# Milestone 6.17B — credential separation candidate

Base: published, locally validated 6.17A commit
`6800dd59e477e112e0c638656107d924b2cb9706`.
Candidate branch: `integration/m6.17-credentials`, not the stable feature
branch.

## Storage and compatibility

- Native harness environment keys still use `provider-api-keys.json` and
  existing device-publication, claim, subscription and account login paths.
  The common credential reader now refuses malformed, non-regular,
  symlinked, oversized or non-private POSIX credential files. Its native
  on-disk format and public APIs have not changed.
- Direct metered API credentials use `api-provider-credentials.json` and
  the common atomic credential writer. The `api-providers.json` registry
  version 2 stores metadata, opaque random credential references and all
  existing receipts/reservations, not the credential field. Each active
  reference binds its secret to the account ID, exact base URL and protocol.
  Distinct accounts may use the same provider or endpoint. Neither keys
  nor references are returned by registry/history APIs; direct keys are
  never added to the native environment or shared device settings.
- The first authorized local access to a legacy registry migrates it inside
  the daemon's serialized store transaction, without calling a provider.
  Legacy account IDs, models, settings and receipts stay intact. Dormant
  disabled account keys are not carried forward. Re-enabling requires
  explicit rediscovery with a supplied key. LAN, agent and grant callers
  are refused before access or migration.
- An atomic write of the private credential file stages new immutable
  references without removing existing ones; an atomic registry rename
  commits the references. Old keys are then pruned. If interrupted before
  commit, the old registry still points only to the old key; if interrupted
  after commit, only current references can dispatch. A subsequent
  successful read prunes unreferenced staged keys. A missing, malformed,
  mismatched or unsafe credential store fails closed instead of switching
  accounts or issuing a provider request. Disable does not cancel an
  already-authorized in-flight request.
- Files are owner-only (0600 on POSIX), not encryption, secure erasure
  or an operating-system keychain. No credentials are transported to the
  renderer or migrated from external native sign-in stores. Do not run
  two daemon versions against the same profile.

No provider calls, existing user keys, permanent profile or production
projects are needed for validation. Provider capability and route-convergence
work (6.17C) remains separate.

## Automated validation

Run `bash scripts/validate-m6.17.sh` with exact lockfile dependencies and
Playwright Chromium installed. The script retains the 6.17A contract,
typecheck, renderer and browser gates, and now adds the native credential
store and selected native login regression tests. The direct API package
covers legacy migration, restart, account/endpoint binding, native
projection isolation, independent rotation and disable, interrupted
migration and failed registry commit, permission/corruption failures,
and pre-upgrade snapshot rollback. The HTTP controller covers redaction
and denial of LAN, agent and grant callers before migration.

Expected live provider requests: zero; maximum paid requests: zero.
The browser fixture uses intercepted APIs; a PASS does not establish
live-provider authentication or inference.

## Rollback and launch gate

Do not use this candidate with a permanent profile until the isolated
validation has passed. Before a first upgrade, stop AO and retain a private
backup/snapshot of its existing data directory using the OS/file-system
backup facility. Do not upload the profile or credential files. Keep the
backup private and never share logs containing keys.

Before allowing any real requests or modifying provider settings, verify
that the upgraded profile opens and the expected accounts and receipt
history are present. If it does not, stop AO, return to the validated 6.17A
commit, and restore the complete pre-upgrade profile snapshot (do not merely
switch commits on a version-2 registry). The isolated rollback test restores
the original legacy registry bytes and checks account and reservation parity.

A snapshot rollback is safe only for the pre-usage upgrade check. After
new sends or credential edits, restoring an older snapshot would lose
new history and spending reservations; stop further sends and retain the
current private profile for a reviewed recovery instead. Do not use
rollback to reset budgets or resurrect retired credentials. No live
credential migration or rollback is claimed by the test.

The subsequent [6.17C routing candidate](fork-provider-routing-6.17c.md)
branches from the locally validated 6.17B candidate. It introduces no additional
credential migration; its automated gate includes all preceding checks.

# Milestone 6.16 — upstream integration decision record

## Pinned revisions and disposition

- Previous common ancestor: fcf980be2df0217d4c46dd433377eefaef383d8d.
- Working fork: 399732c5d27e06db346d02d5a650b14bd9dc2b1c.
- Upstream main candidate: 459a95e9637daedbf16e6e6a0cead2213cc608a2.
- 45 fork commits, 345 upstream commits; full rename-aware upstream delta:
  2,602 file entries, 161,604 insertions, 39,744 deletions.
- 221 fork paths changed since common ancestor; 84 overlap; 23 actual merge
  conflicts resolved. No unresolved index entries. Source-level integration
  is intentionally isolated from the working fork and permanent local profile.

## Adopt, adapt, retain

| Boundary | Decision in candidate | Follow-up |
|---|---|---|
| Native workspace / file explorer | Adopt upstream shared Files panel; retire obsolete cloud explorer test that covered a removed surface | Verify common inspector and local API tool access independently |
| Native Codex execution | Adopt relocated chatdriver/codexappserver and upstream hosted workspace support; preserve local read-only per-turn sandbox and approval rules | Native lifecycle to be shared with API adapter only after parity |
| Session recovery and queues | Merge upstream recovery, greeting redelivery tests and fork identity/knowledge handling; no cloud knowledge injection | Retain receipts until migration/restart parity |
| Tool selection, stop, mentions and review | Adopt upstream native changes from synchronization; retain narrower local permission and bounded workflow policy | Native mentions are not global workforce routing; integrate existing APIs rather than clone |
| API contracts and translations | Regenerate OpenAPI and renderer types; merge upstream keys and retain all local workforce keys in ten locales | Exact dependency renderer verification required |
| Dependency security | Retain fork security upgrades where possible, including Electron 44.13.3 rather than upstream 44.13.1 | Validate exact lockfile and packaged runtime; no claim of security certification |
| Direct API / DeepSeek | Retain direct HTTPS protocol, scoped repository grants, local receipts and optional budget | Consolidate common provider view, lifecycle, accounting; never force DeepSeek CLI |
| Workforce and project group chat | Retain global identities, project-specific bindings, Dynamic/Locked policy, compact chat and variable team orchestration | Reuse native controls and scheduler only with parity |

No blanket deletion of fork code. Upstream's session mentions, native
review/stop machinery, shared workspace panel and usage reporting are
reuse points, not proof of equivalence to all local requirements.

## Validation and release gate

- Targeted Go tests cover direct providers, identities, native Codex driver,
  HTTP controllers, chat, session manager, MCP, SQLite and HTTP server.
  Three focused packages passed, then six integration packages passed with
  362 top-level test cases (excluding nested subtests).
- Offline Python/Node acceptance, diagnostics, DeepSeek and preflight: 47 passes.
- Compatibility renderer run (cached dependencies): 77 of 78 passed initially;
  one workforce mock supplied a catalog shape instead of provider registry.
  Corrected mock; targeted rerun passed. 78 distinct cases pass across runs.
- Exact npm dependency installation blocked by missing offline zwitch package.
  Cached renderer tests are not a replacement for exact dependency tests.
  Cached TypeScript check was killed (exit 137); no typecheck pass claimed.
- OpenAPI generation, doc links and diff whitespace against upstream passed.
- No actual model turns, paid calls, project changes, operational database
  migration, broad frontend suite, full browser acceptance or packaging.

Promotion requires a clean exact-dependency install, targeted renderer
regression/typecheck, browser group chat/settings/inspector check, local
profile restart and migration checks on a disposable copy, and explicit
review of this integration. Do not run paid provider tests by default.

## Validation update — 2026-12-31

- Candidate: `71f1be372933ef82c744ba2e3ddf0e6631e620a8`, fast-forward
  from `2b8486e8e`. Updated macOS validation log confirms all 26 tests
  across routing, workflow and titlebar navigation passed (7 seconds);
  TypeScript `tsgo --noEmit` passed. The exact dependency installation and
  earlier 78 renderer cases also passed. The Vite mixed-exports message is
  a warning, not a validation failure.
- Disposable migration/reopen: seeded a project with a workforce definition,
  model/effort settings, native Codex session and immutable identity binding
  using the pre-sync revision; copied its database/profile, opened with the
  candidate, closed and reopened in a separate process. All three phases
  preserved the checked fields. This is not a migration of production user
  data, nor a full Electron/daemon restart.
- Targeted browser attempt: group workspace, inspector toggle and settings
  dialog could not start because the system Chromium executable was absent
  (exit 127). No assertion ran; classify as BLOCKED, not a verified code
  regression. The macOS browser check remains outstanding.
- No model calls, provider spending, broad retests or active project changes.
  Do not promote an unvalidated operational profile. The audited source
  candidate is ready to publish to its isolated integration branch; promote
  the working branch only after the remaining browser/restart review gate.

## Final macOS browser validation update — 2026-12-31

- User-supplied `ao-m6.16-final-browser.log` records 2/2 passing browser
  regressions: inspector toggle (5.9s) and Settings confirmation stacking
  (3.1s); total 14.1s. No regression or additional fix indicated.
- The mixed-exports warning is non-fatal; AO_DEV_API_TARGET was intentionally
  unset for the renderer/mock browser checks. This is not evidence of a
  functioning live daemon.
- The prior exact-dependency renderer run passed 23 ProjectTeamChat tests,
  but the separate group-chat browser navigation check was not recorded
  in the final log. Await explicit confirmation of that UI check; do not
  misrepresent component coverage as browser coverage.
- The candidate `71f1be372933ef82c744ba2e3ddf0e6631e620a8` is a descendant
  of working fork `399732c5d27e06db346d02d5a650b14bd9dc2b1c`; its tracked
  checkout is clean. GitHub still has the previous working branch head and
  does not have the integration commit. Publish the exact validated commit
  from the user's worktree (no force); only promote the working branch by
  fast-forward once the remaining check is confirmed.
- No further broad regression or paid model runs needed for these gates.

## Revised remaining roadmap

1. 6.16 — source integration and exact-dependency targeted validation passed;
   inspector/settings browser checks passed; promotion remains gated on group
   workspace confirmation and final fast-forward. Preserve the
   Electron patch and previous working revision.
2. 6.17 — reuse native account/model catalog and tool capability discovery;
   keep direct API credentials as a secure, separately authorized path.
3. 6.18 — consolidate native/API lifecycle, queues, receipts and scoped context;
   use upstream Codex driver and stop/recovery rather than another scheduler.
4. 6.19 — use native usage/reporting and upstream pricing fixes; map direct API
   receipts idempotently, keep optional provider budget distinct from actual bill.
5. 6.20 — reuse shared native Files/SCM/review surfaces; retain scoped grants,
   failed-check veto, read-only constraints, explicit approval/no push.
6. 6.21 — unify task-sized workforce planning over common executors; retain
   explicit bounded collaboration and no silent paid fallback.
7. 6.22 — compact group chat UI adopts native components where applicable;
   retire duplicates only after migration, restart and rollback proven.
8. 6.23 — consolidated isolated acceptance, redacted diagnostics, exact
   dependency and packaging checks; other providers only on request.

See [6.15 alignment policy](fork-upstream-alignment.md) for acceptance details.

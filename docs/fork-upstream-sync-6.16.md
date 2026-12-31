# Milestone 6.16 — upstream integration decision record

## Pinned revisions and disposition

- Previous common ancestor: fcf980be2df0217d4c46dd433377eefaef383d8d.
- Working fork: 399732c5d27e06db346d02d5a650b14bd9dc2b1c.
- Upstream main candidate: 459a95e9637daedbf16e6e6a0cead2213cc608a2.
- Integration source merge: 2b8486e8eecc8da3eb084796c86d51ddcbd82b89.
- Renderer compatibility fix: 71f1be372933ef82c744ba2e3ddf0e6631e620a8.
- Final validated candidate: 78c12b66a0f19d928850e9960166a85c980d7ef9.
- Acceptance completed: 2026-12-31; publication target is the separate
  `integration/m6.16-upstream` branch, not the existing working branch.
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
| API contracts and translations | Regenerate OpenAPI and renderer types; merge upstream keys and retain all local workforce keys in ten locales | Exact dependency renderer verification passed |
| Dependency security | Retain fork security upgrades where possible, including Electron 44.13.3 rather than upstream 44.13.1 | Validate exact lockfile and packaged runtime; no claim of security certification |
| Direct API / DeepSeek | Retain direct HTTPS protocol, scoped repository grants, local receipts and optional budget | Consolidate common provider view, lifecycle, accounting; never force DeepSeek CLI |
| Workforce and project group chat | Retain global identities, project-specific bindings, Dynamic/Locked policy, compact chat and variable team orchestration | Reuse native controls and scheduler only with parity |

No blanket deletion of fork code. Upstream's session mentions, native
review/stop machinery, shared workspace panel and usage reporting are
reuse points, not proof of equivalence to all local requirements.

## Validation and release gate

**Decision: GO for isolated integration-branch promotion.** All agreed 6.16
scoped acceptance checks passed. The final reviewed SHA above includes the
browser navigation regression test. The completion-record commit changes
only documentation; it does not alter the validated application or tests.

| Gate | Recorded result |
|---|---|
| Targeted Go tests: providers, identities, native Codex, HTTP, chat, sessions, MCP and SQLite | PASS — 362 top-level cases (excluding nested subtests) |
| Offline Python/Node acceptance, diagnostics, DeepSeek and preflight | PASS — 47 checks |
| Exact product-ui and frontend locked dependency installation on the disposable macOS checkout | PASS |
| Targeted renderer regression after exact install | PASS — 78/78 |
| Follow-up renderer compatibility regression at `71f1be37` | PASS — 26/26; renderer TypeScript check passed |
| Disposable SQLite migration/reopen and persistence | PASS — project, identity, model/effort and native session binding preserved |
| Browser inspector toggle and Settings confirmation stacking | PASS — 2/2 in 14.1s |
| Browser team workspace navigation and group/DM separation, usage panel and no team mutation | PASS — 1/1 in 9.2s; `typecheck:e2e` passed at `78c12b66` |
| OpenAPI generation, documentation links and source integration whitespace | PASS |

Evidence includes the prior targeted backend/offline and disposable-profile
acceptance records and the supplied local logs `ao-m6.16-validation.log`,
`ao-m6.16-typefix(1).log`, `ao-m6.16-final-browser(1).log` and
`ao-m6.16-group-chat.log`. The final browser log states the full validated
SHA, `typecheck:e2e`, one passing Playwright case and `VALIDATION PASSED`.
The 26 focused tests overlap the earlier suite; do not add test counts as
if they were entirely distinct.

The initial cached installation/typecheck limitations and five renderer
TypeScript errors were superseded by the exact-install and compatibility
fix validation. The browser logs still report Vite `MIXED_EXPORTS` and an
unset `AO_DEV_API_TARGET`; the latter is expected for this intercepted,
read-only renderer fixture and is not evidence of a running daemon.
Neither warning failed the browser tests.

No model turns, paid API requests, permanent profile changes, active project
mutations, broad frontend rerun or desktop packaging are claimed. The browser
fixture does not prove live provider execution. Packaging and consolidated
release testing remain in 6.23; this is not general production certification.

Publish the reviewed candidate and this documentation-only record to
`integration/m6.16-upstream`. Verify the remote ref and preserve
`feature/local-teams-memory` at its original pinned revision. No force push,
merge into the working branch, or migration of permanent user data is
part of this promotion. If publication is blocked, retain the validated
candidate and retry only Git publication after resolving access.

## Revised remaining roadmap

1. 6.16 — scoped validation complete; isolated-branch publication is the
   remaining administrative step until its remote ref is verified. Preserve
   the Electron patch and previous working revision.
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

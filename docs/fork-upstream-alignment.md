# Milestone 6.15 — upstream alignment and consolidation

Decision record, 2026-12-31. This is the governing roadmap for work after
6.14; the [team milestone history](fork-local-team.md) remains a record of
what was implemented and accepted, not a list of features to reimplement.

## Scope and evidence

- Fork: `devera-av25/agent-orchestrator`, `feature/local-teams-memory`,
  audited head `94a8413dfa91ec71c06e5b336a1d6b094e8c24fc`.
- Original: `OrchestratorInc/agent-orchestrator`, pinned upstream commit
  `fcf980be2df0217d4c46dd433377eefaef383d8d`. GitHub compare reports
  44 fork commits ahead, zero behind, 219 changed paths (69 added,
  150 modified, zero removed). The merge base is the pinned upstream.
- The live upstream main comparison against that baseline reported 344
  upstream commits ahead and zero behind. Its file list hit the 300-path
  compare ceiling; **that is not a complete current-main inventory**.
  Record the exact latest upstream SHA and obtain its complete tree/diff in
  an isolated integration checkout before replacing any implementation.
  Do not silently rebase the working fork in this audit.
- Evidence: pinned upstream source, exact fork source (26 downloaded files
  verified by Git blob hash), full fork changed-path inventory, and the
  existing milestone/acceptance documentation. See
  [changed-path inventory](fork-upstream-inventory.md) for every changed path.
  Inventory classification is by functional family; this is not a line-by-line
  review of all 219 files, a security certification, or a fresh live run.
- Audit changes documentation only. Existing working implementation,
  acceptance scripts, history, local profiles, credentials, test cases and
  runtime behavior are preserved. A proposed replacement is not a completed
  migration. No model/API calls, no daemon restart, no destructive cleanup.

## Engineering rule: reuse, adapt, build

1. **Reuse** a native component unchanged where it meets the requirement.
   Link to the existing implementation and tests. Do not add another store,
   queue, worktree engine, terminal, cost page or review engine.
2. **Adapt** the existing component, its interface or an adapter if a verified
   requirement is missing. Add the smallest useful extension, retaining its
   native lifecycle, security and data ownership. Prove both native and fork
   paths still work.
3. **Build** only a demonstrably missing capability. Record the exact
   upstream search, incompatible alternatives, gap, ownership and acceptance
   criteria before a new subsystem is approved.
4. **Retire** duplicate paths only after the replacement passes parity and
   restart/migration tests. Preserve identifiers, receipts, history, permissions
   and rollback; never migrate a user's operational project as a test.
5. Recheck current upstream at each implementation gate. Upstream changes
   may eliminate a planned milestone. A UI capability is not proof of a
   backend capability, and a harness's existence is not proof of authentication,
   command safety, subscription eligibility, or working model discovery.

## Alignment and ownership map

R = reuse; A = adapt/merge; B = build/retain genuine fork gap. D = duplicate
responsibility candidate to retire after parity, never a delete instruction.
Paths below are source-level evidence at the pinned revisions.

| Requirement | Existing upstream owner/evidence | Fork owner/evidence | Decision and boundary |
|---|---|---|---|
| Local daemon, desktop, project/session navigation | Existing daemon, project/session service, SQLite, Electron renderer and route/sidebar | `scripts/run-fork-local.sh`, preflight, project team routes | R + A: use upstream app; preserve local-only isolated profile, localhost restrictions, durable data. Do not create a second desktop runtime. |
| Projects, project identity, standing instructions | `backend/internal/domain/projectconfig.go`, `backend/internal/storage/sqlite/store/project_identity_store.go` (project bot identity, revision, role overrides) | `backend/internal/domain/team_member.go`, project config/team roster | A: extend native project configuration and revision/storage APIs; bot identity is not a reusable specialist roster. Preserve legacy field decoding. |
| Global workforce and project bindings | Native orchestrator/worker roles, session delegation and project identities | `backend/internal/httpd/controllers/workforce.go` (workforce.json, stable IDs, local-only revision), `backend/internal/teamidentity/binding.go` | B + A: retain global role definitions and project-scoped binding; use native project/session persistence and delegation. No global project memory or pre-spawned sessions. |
| Memory, project knowledge and context | `backend/internal/service/session/memory_files.go` (bounded Claude memory roots, fingerprints, os.Root), chat side memory and handoff | `backend/internal/teamidentity/knowledge.go`, fork memory file roots and MCP team knowledge | A: reuse native bounded memory access; retain project shared/member/session scopes and roster graph only. No cross-project/DM spill, no duplicate memory editor. |
| Native session lifecycle, initialization, resume | `backend/internal/service/session/delegation.go` (DelegateTask), `backend/internal/session_manager/task_preparation.go` (PrepareTaskWorkspace), chat controller, provisioning queue and hibernation | `frontend/src/renderer/lib/team-workflow-initialization.ts`, binding and subscription checks | R + A: keep lazy project-local creation and safe resume via native services; use one session identity and lifecycle. |
| Group chat, DM, mentions, forwards | Native conversation/history, client payload, bot mention, turn queues, native chat view | `backend/internal/teamidentity/message.go`, `backend/internal/service/chat/team_message.go`, `frontend/src/renderer/components/ProjectTeamChat.tsx` | A + B: keep group/DM channel projection, exact tagged receipts, named recipients, forwards. Reuse native conversation engine/history; do not copy complete transcripts or make another native transport. |
| Parallel execution, queued messages and autonomous delegation | `backend/internal/service/chat/queue.go`, `backend/internal/service/chat/provisioning_queue.go`, `backend/internal/service/session/delegation.go`, `backend/internal/mcpserver/orchestration.go` | `backend/internal/service/chat/team_workflow.go` (StartTeamWorkflow, waitTeamTurn; workflow state), team activity UI | A + D: reuse native dispatch, stop, per-session serialization and spawn controls; retain bounded task-sized team plan, scoped stage receipts and final synthesis. Do not substitute unbounded worker spawning for explicit plan approval. |
| Agent selection and variable team size | Native delegation with role overrides, orchestrator worker tools | `frontend/src/renderer/lib/workforce-routing.ts` (recommendRecipient, recommendCollaborationTeam), team workflow UI | B + A: task-role recommendation is the differentiation; call native delegation once a plan is authorized. Generalize stage labels; do not default to three agents or make every message a workflow. |
| Provider setup, accounts, auth status, inventory | `backend/internal/service/agentaccounts`, `backend/internal/service/agentauth/provider_catalog.go`, `backend/internal/harnessendpoint`, `backend/internal/providerkeys`, native harness login/settings UI | `frontend/src/renderer/components/APIProviderSettings.tsx`, API provider registry, workforce provider inventory | A + D: one settings and capability inventory across native and direct API. Preserve provider/account distinction, auth checks and explicit endpoint/protocol; native auth catalog saves harness credentials, not generic HTTP execution. |
| DeepSeek direct API / universal adapters | Native DeepSeek harness and DeepSeek key login, custom endpoints and model catalog | `backend/internal/service/apiproviders/provider.go` (HTTP discovery, OpenAI-compatible and Anthropic protocols; direct API store) | B + A: user explicitly chose conventional API, not DeepSeek CLI. Keep thin direct HTTP adapter and provider-specific translation; bridge to native execution contracts. Do not replace it with a harness or imply every compatible endpoint supports tools. |
| Secrets and registry persistence | `backend/internal/providerkeys/store.go` (atomic reviewed environment keys, no values in responses), agentaccounts and auth stores | `api-providers.json` combines APIKey, metadata and receipts; private temp-file write, mode check, local-only | A + D: one credential-storage abstraction, with independent account/endpoint references and no exported secrets. Existing env store is name-indexed and publishing is optional; do not force arbitrary API keys into shared env or conflate multiple accounts. Split receipts from credentials only after authenticated migration, permissions and rollback; never log or export live keys. |
| Model, provider and reasoning routing | `backend/internal/adapters/agent/modelcatalog`, native turn settings, provider switch, account handoff | `frontend/src/renderer/lib/execution-routing.ts`, `team-routing.ts`; API selectModel and per-provider effort | A + D: one capability-aware execution policy and resolver, server-authoritative; keep independent Dynamic/Locked dimensions and global/agent/project/message inheritance. Renderer localStorage policy and API-specific selector are overlapping sources; migrate without losing overrides. Keep explicit provider permission and provider-specific effort validation. |
| Cross-provider conversation continuity | `backend/internal/service/chat/provider_switch.go`, `switch_and_continue.go`, `handoff_note.go` (builds native handoff without a model call), native provider switch controller | `frontend/src/renderer/lib/team-continuity.ts` (latest scoped source, bounded context), API messagesFor/history | A + D: reuse native handoff machinery/adapt it for channel-scoped context; preserve same identity, project, completed source receipt, bounded context and provenance. Never copy native DM/private context into API/group or use an empty failed source as latest. Explicit metered consent before external transfer. |
| Usage, limits, estimates, pricing | `backend/internal/service/usage/report.go` (ReportReader, project filters), collector, price overrides, limit history; `frontend/src/renderer/components/usage/UsageSpend.tsx` | `frontend/src/renderer/components/ProjectTeamUsage.tsx`, usage-report group projection; API usageToday/estimatedCost and receipt reservation | R + A + D: native usage report is sole reporting surface; ingest actual API counters exactly once and group by workforce/project/account. Keep opt-in budget reservation and uncertain cost/idempotency guard as a separate authorization concern. No fabricated quota, pricing or subscription charges; unknown stays unknown. |
| Permission modes and agent security | `backend/internal/ports/chat.go` (ChatDriver, ChatConversation, MissingCapabilitiesForPermissions, ChatSandboxProber), native approval controls, worker guard | Native read-only workflow guard, bounded repository grant, explicit allowMetered, API repo modes | A: enforce capabilities in the backend for each request. A provider must not be advertised as native mutable Chat unless streaming, approvals (where required), interrupt and resume requirements are proven. Do not weaken native guard or substitute a prompt for a sandbox. |
| Repository workspace and file access | `backend/internal/session_manager/task_preparation.go`, `backend/internal/adapters/workspace/gitworktree`, `backend/internal/service/fsbrowser`, session workspace file endpoints, native explorer | `backend/internal/service/apiproviders/repository.go`, `workspace.go` (makeWorkspace/writeWorkspace/publishWorkspace), explicit tracked HEAD snapshot | A + D: prefer native workspace, diff and file boundaries; API's 1–4 granted tracked files snapshot is a distinct minimal exposure boundary. Adapt an authorized confined workspace adapter, not production checkout, and preserve scope/commit fingerprint. Replace standalone Git workspace plumbing only if parity proves identical isolation. |
| Terminal, commands and test execution | Native shell terminals, shell agent, session terminal and permission channels; standalone user terminal is not agent sandbox | `backend/internal/service/apiproviders/workspace.go` runCheck and sandboxPython; fixed git whitespace check | R + A: reuse terminal UI, native sandbox capability and approval machinery where proven. Never wire arbitrary agent commands to a user shell or expose credentials. Keep restricted check executor if native sandbox cannot protect API-only operations; fail closed. |
| Code review, correction, quality gates | `backend/internal/service/review/review.go`, `backend/internal/review` engine, `backend/internal/ports/reviewer.go`, existing reviewer adapters and Git review UI | `backend/internal/service/apiproviders/workflow.go` (RunRepositoryWorkflow, RepositoryReviewer), workspace reviewGate/approvedChecks | A + D: adapt native review engine/receipt adapter rather than maintain another general review engine. Retain evidence-only reviewer, distinct identities, failed-check veto, single bounded correction and explicit no auto merge. Existing review engine may require real worktree and native harness; prove suitability first. |
| Unified chat UI, settings, native inspector | Existing ChatWorkspace, TurnSettingsBar, SettingsDialog, sidebar, review rail, explorer/terminal | ProjectTeamWorkspace, ProjectTeamChat, ProjectTeamWorkflow, TeamExecutionPolicy, ProjectTeamSidebarLink, API mode | A + D: project group chat is the added aggregation surface; reuse native composer controls, account/model chooser, status, approval and transcript renderer where possible. Separate hidden workflow panel, no permanent large card. Keep DM entry and native chat links. Do not clone inspector or terminals. |
| Git, SCM, artifacts and notifications | Existing workbench, PR/SCM services, artifacts, notifications and review/terminal surfaces | Fork integration changes in workspace/SCM hooks, sidebar, titlebar, browser and terminal fixes | R: no new implementations; check regression fixes against updated upstream before retaining or dropping each. Never auto-push or auto-merge. |
| Automated acceptance and diagnostics | Existing Go tests, Vitest, Playwright, smoke harnesses | fork acceptance Python, diagnostic ZIP, isolated profiles and dedicated Playwright fixture | A: share native fixtures and test runners; retain fork-only scenario orchestration, redaction, paid gates, actual restart/replay and offline-first targeting. Do not rerun 24k tests for a docs/UI-only change. |
| Security hardening and packaging | Existing daemon ownership/worker guards, launch and auth tests, shell runtime | Changes to LAN listener, worker guard, daemon, attribution, runtime, lockfiles and preflight | A: compare each fix with latest upstream and keep fail-closed behavior. No wholesale revert; verify dependencies and packaging separately if changed. |

## What should converge

The confirmed overlap is responsibility, not proof that the fork code can
be deleted today. These are the highest-value consolidation candidates:

- **P0: provider setup/credentials and model routing.** A shared provider
  capability/account view and one execution-policy resolution path. Direct API
  keys currently live with receipts in a local private JSON file. Native keys
  have different scope. Introduce a secure abstraction; do not publish API
  credentials into the OS environment or silently bill a new provider.
- **P0: execution and history.** Native chat owns native turn IDs, queues,
  state, and handoffs; API Store.Run and RunWithRepository have separate
  receipts, dispatch and context. Adopt native lifecycle and normalize API
  events/receipts where the native contract fits. Keep the direct protocol
  implementation and truthful capabilities; an API adapter without proven
  resume/interrupt/approval/streaming is not a full native Chat driver.
- **P1: usage.** ReportReader and UsageSpend already implement project
  reporting. Per-agent rollups are useful; a separate accounting/reporting
  engine is not. Map API events to a durable deduplication key; preserve
  historical totals, cached/unknown fields and cost reservation.
- **P1: workspaces/tools/review.** Native worktree/diff/review mechanisms
  already exist; the API workspace and workflow are intentionally more
  restrictive. Extract reusable safe primitives without expanding access,
  then make one bounded collaboration planner call native or API executors.
- **P2: UI and tests.** Shared native composer/provider settings/status and
  inspector; keep the group chat, global workforce and project-aware views.
  Replace duplicated fixtures only after tests demonstrate the same behavior.

No broad rewrite. Migrate behind a reversible dispatch boundary; read legacy
data until verified migration; no dual charging, dual delivery, dual execution,
or divergent writable history. Record data version, stable idempotency IDs,
source provider, model, reasoning, identity, project and channel. Tests must
prove replay after restart returns the existing receipt rather than dispatching
again. New settings default to the established behavior; no forced changes to
existing per-agent locks.

## Revised remaining roadmap

Prior milestones 2–6.14 remain implementation history, with their original
acceptance scope. In particular, the user's 39/39 native checks and later
unified 15/15/14/14 are reported historical results, not rerun evidence here.
Milestones 6.9–6.14 describe bounded direct API tools, selected-file workspace,
checks and review; they do **not** establish full arbitrary API agent execution.
The roadmap below supersedes new parallel engines or duplicate tooling.

| Milestone | Priority / action | Exit criteria (targeted, not blanket rerun) |
|---|---|---|
| 6.15 | Audit and decision record | Fork baseline scope, source evidence, full changed-path inventory, revised roadmap committed; no runtime changes. |
| 6.16 | P0 — fresh upstream delta and integration plan | Fetch/pin exact upstream head, enumerate complete changes locally (not capped compare), map conflicts/new matches to this matrix, identify upstream fixes to drop/adopt. Prepare isolated integration branch, preserve original fork head and data; no automatic merge into working branch. Test only touched contracts. |
| 6.17 | P0 — consolidate provider/account/secret and execution policy | Native settings/capability catalog plus direct API accounts, DeepSeek conventional endpoint retained; dynamic/locked provider/model/effort independently resolved server-side, existing locks migrate, local credential redaction, no auto-paid fallback. Mock discovery/auth/effort, compatibility and policy precedence; restart with disposable credentials, negative unauthorized tests. |
| 6.18 | P0 — unify execution/receipts/continuity | Native turn contracts as source of lifecycle; capability-gated direct API adapter; scoped handoff, busy/queue/interrupt/resume semantics explicitly supported or visibly unavailable. Offline native/API fixtures, idempotency and restart, no cross-project or DM leakage; one explicitly authorized disposable DeepSeek ↔ Codex check if needed. |
| 6.19 | P1 — consolidate usage/accounting and spending | Native usage report and per-agent group projection; API exact deduplicated actual tokens and unknown prices, optional local hard budget separate from reporting; estimated vs billed clear. Reconcile by project/account/model, concurrency and uncertain receipt/restart. |
| 6.20 | P1 — native workspace, tool and review reuse | Capability/permission parity for scoped repository tools, native workspace/diff/review where feasible; failed checks veto approval, bounded correction, read-only sandbox refusal and no arbitrary shell/bypass. Mock tools and temp repos; assert no production mutation, no secrets, no push. |
| 6.21 | P1 — unified collaboration on common executors | Dynamic task-sized global workforce plans, native/native and native/API conditional paths, appropriate independent parallel work and serialized same-identity writes, stable receipts, review only after dependencies. Explicit plan/budget caps, no unapproved spawning/retries, provider unavailability visible. Offline plan/queue/restart and narrowly authorized mixed live scenario only if supported. |
| 6.22 | P2 — compact shared UI and migration cleanup | Reuse native chat controls/inspector and provider settings; group chat and DM remain intuitive. Migration parity and rollback proven before removing superseded code. Targeted renderer tests at two sizes/themes plus accessibility and previous group/DM contracts. |
| 6.23 | P2 — release acceptance and remaining-provider readiness | One automated isolated acceptance with redacted ZIP, full restart, previous data preserved, no model calls by default. Enable real paid/provider tests only with explicit scope; broader upstream CI is a release gate when appropriate, not a per-fix loop. Additional providers only on demand after compatibility validation. |

### Provider scope

| Provider / path | Current position | Next decision |
|---|---|---|
| Codex native | Existing native primary path, previously accepted | Reuse existing driver, model/account capability discovery; preserve subscription behavior. |
| Antigravity native | Existing native path; previous model/effort and continuity fixes | Reuse capability negotiation; don't claim every advertised model or reasoning mode works. |
| Claude Code native | Existing account/harness path; subscription availability not guaranteed | Reuse, validate only when user has authorized usable account; no substitute credentials. |
| DeepSeek direct API | Primary new API path; existing conventional HTTP adapter and bounded repository controls | Prioritize; preserve direct API, discovery, tool validation, optional budget and provider-side output defaults. |
| OpenAI-compatible / Anthropic-compatible custom APIs | Protocol-oriented text path, not proof of all vendor semantics | Credentials and capability discovery only; tool enablement per adapter after tests. Never send secrets to guessed URLs. |
| Other installed harnesses (Continue, Pi, Grok, Cline, Kiro, DeepSeek CLI, etc.) | Inventory/discovery is not execution acceptance | Reuse upstream adapters where suitable; no additional provider integration milestone now unless a real need remains. |

## Regression and migration policy

- Each implementation cycle must state scope, changed files, specifically
  selected regression tests, expected model turns and maximum paid requests
  before execution. Select native tests for adopted interfaces plus fork tests
  for retained behavior. Do not weaken assertions merely to make them pass.
- Validate offline first, and stop on regressions; distinguish failed,
  blocked, skipped and unverified. On failure capture first error, tool
  versions, revision, test names and redacted diagnostics automatically.
- Preserve permanent local profile and existing Git worktrees; testing uses
  disposable profiles/repos and no production tokens by default. A live run
  must explicitly authorize account/provider and bounded spend/calls.
- Run broad upstream CI only for integration/release or changes whose impact
  is genuinely broad. Do not repeatedly run the entire suite for a targeted
  fix. Never treat a mock pass as proof of real provider execution.
- Before retiring a duplicate, require a parity matrix, migration/restart
  checks, unchanged operational project data, rollback plan, and a commit
  that removes only proven superseded behavior.

## Recommended next implementation

The [6.17 provider policy validation candidate](fork-provider-policy-6.17.md)
implements the first daemon-owned policy boundary. The isolated 6.17C
commit has now passed the full local offline validation gate. See the
[6.17B credential candidate](fork-provider-credentials-6.17b.md) and
[6.17C capability-aware routing candidate](fork-provider-routing-6.17c.md)
for the successive compatibility boundaries and automated gates.
The [6.18A receipt lifecycle candidate](fork-receipt-lifecycle-6.18a.md)
records 6.17 local acceptance and has passed its full local gate. The
[6.18B daemon continuity candidate](fork-continuity-authority-6.18b.md)
records that acceptance and makes automatic context projection daemon-owned.
The [6.18C cross-transport admission candidate](fork-cross-transport-admission-6.18c.md)
records the full 6.18B offline pass and protects explicit team dispatches
with a shared daemon admission gate. Remaining lifecycle convergence and
ordinary native session entry points are outside that boundary.
The [6.19A usage accounting candidate](fork-usage-accounting-6.19a.md)
records the full 6.18C offline pass and exposes complete project-scoped
direct API receipt totals. The [6.19B team usage dashboard candidate](fork-usage-dashboard-6.19b.md) records the 6.19A acceptance and integrates the separate native and direct API reporting windows.

See the [6.16 integration decision record](fork-upstream-sync-6.16.md) for the
pinned sync, dispositions and completed acceptance checks. After verification
of the isolated integration branch publication, 6.17 and 6.18 are the
highest-value cycle for DeepSeek and native/API continuity. Keep existing functionality working while migrating one boundary
at a time. No further separate orchestration platform, custom terminal,
new provider catalog, or general review engine is authorized by this roadmap.

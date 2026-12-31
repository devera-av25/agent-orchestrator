# Milestone 6.15 — complete fork changed-path inventory

Companion to the [alignment decision record](fork-upstream-alignment.md).
Comparison: pinned upstream `fcf980be2df0217d4c46dd433377eefaef383d8d` to audited fork `94a8413dfa91ec71c06e5b336a1d6b094e8c24fc`.

This is the complete 219-path fork delta, mechanically classified by responsibility. It includes production, test, configuration, translation, generated and documentation files. A modified path is not evidence it is redundant. Decisions are proposed at family level; individual hunks require review before migration. No path is approved for deletion. Latest upstream main has a separately capped comparison, not represented here.

| Family | Paths | Added | Modified |
|---|---:|---:|---:|
| 01 Documentation and roadmap | 2 | 2 | 0 |
| 02 Acceptance, diagnostics and browser regressions | 30 | 14 | 16 |
| 03 Dependencies and lockfiles | 5 | 0 | 5 |
| 04 Direct API integration, repository grants and review | 13 | 13 | 0 |
| 05 Workforce, project identity and binding | 19 | 14 | 5 |
| 06 Workflow and native delegation | 23 | 9 | 14 |
| 07 Native chat, queue, handoff and receipt projection | 12 | 4 | 8 |
| 08 Provider/model/effort configuration and routing | 19 | 7 | 12 |
| 09 Memory and scoped knowledge/MCP | 6 | 0 | 6 |
| 10 Usage, reporting and accounting | 4 | 1 | 3 |
| 11 Shared desktop UI and navigation | 31 | 4 | 27 |
| 12 Native workspace, review, terminal and inspector | 22 | 1 | 21 |
| 13 Local security, runtime and attribution | 17 | 0 | 17 |
| 14 Shared API contracts and service integration | 11 | 0 | 11 |
| 15 Existing upstream regression/compatibility fixes | 5 | 0 | 5 |
| Total | 219 | 69 | 150 |

## 01 Documentation and roadmap

| Path | Change | Proposed disposition |
|---|---|---|
| `docs/fork-local-mvp.md` | added | Retain; historical evidence, supersede future roadmap |
| `docs/fork-local-team.md` | added | Retain; historical evidence, supersede future roadmap |

## 02 Acceptance, diagnostics and browser regressions

| Path | Change | Proposed disposition |
|---|---|---|
| `frontend/e2e/browser-address-centering.spec.ts` | modified | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `frontend/e2e/chat-scroll-overflow.spec.ts` | modified | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `frontend/e2e/ci-auto-inject.spec.ts` | modified | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `frontend/e2e/files-ask-in-chat.spec.ts` | modified | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `frontend/e2e/history-nav.spec.ts` | modified | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `frontend/e2e/inspector-width-recovery.spec.ts` | modified | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `frontend/e2e/local-acceptance/live-team.acceptance.ts` | added | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `frontend/e2e/multi-pr.spec.ts` | modified | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `frontend/e2e/remote-host-retry.spec.ts` | modified | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `frontend/e2e/resize-clamp.spec.ts` | modified | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `frontend/e2e/shell-terminal-tabs.spec.ts` | modified | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `frontend/e2e/smoke-board.spec.ts` | modified | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `frontend/e2e/terminal-viewport-retention.spec.ts` | modified | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `frontend/e2e/titlebar-brand.spec.ts` | modified | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `frontend/e2e/workbench.spec.ts` | modified | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `frontend/local-acceptance.playwright.config.ts` | added | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `frontend/scripts/smoke-web.mjs` | modified | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `frontend/tsconfig.e2e.json` | modified | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `scripts/fork-api-agent-acceptance.py` | added | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `scripts/fork-api-provider-acceptance.py` | added | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `scripts/fork-local-acceptance.py` | added | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `scripts/fork-local-acceptance.test.py` | added | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `scripts/fork-local-preflight.mjs` | added | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `scripts/fork-local-preflight.test.mjs` | added | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `scripts/fork_deepseek_live.py` | added | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `scripts/fork_deepseek_live_test.py` | added | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `scripts/fork_local_reports.py` | added | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `scripts/fork_local_runner.py` | added | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `scripts/run-fork-local.sh` | added | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |
| `scripts/test_fork_api_agent_diagnostics.py` | added | Adapt to native fixtures; retain fork-specific scenarios; recheck upstream fixes |

## 03 Dependencies and lockfiles

| Path | Change | Proposed disposition |
|---|---|---|
| `backend/go.mod` | modified | Reconcile upstream versions; regenerate only as required |
| `backend/go.sum` | modified | Reconcile upstream versions; regenerate only as required |
| `frontend/package-lock.json` | modified | Reconcile upstream versions; regenerate only as required |
| `package-lock.json` | modified | Reconcile upstream versions; regenerate only as required |
| `packages/product-ui/package-lock.json` | modified | Reconcile upstream versions; regenerate only as required |

## 04 Direct API integration, repository grants and review

| Path | Change | Proposed disposition |
|---|---|---|
| `backend/internal/httpd/controllers/api_providers.go` | added | Retain direct protocol/grants; adapt native lifecycle, storage, usage, workspace and review |
| `backend/internal/httpd/controllers/api_providers_test.go` | added | Retain direct protocol/grants; adapt native lifecycle, storage, usage, workspace and review |
| `backend/internal/service/apiproviders/provider.go` | added | Retain direct protocol/grants; adapt native lifecycle, storage, usage, workspace and review |
| `backend/internal/service/apiproviders/provider_test.go` | added | Retain direct protocol/grants; adapt native lifecycle, storage, usage, workspace and review |
| `backend/internal/service/apiproviders/repository.go` | added | Retain direct protocol/grants; adapt native lifecycle, storage, usage, workspace and review |
| `backend/internal/service/apiproviders/repository_test.go` | added | Retain direct protocol/grants; adapt native lifecycle, storage, usage, workspace and review |
| `backend/internal/service/apiproviders/workflow.go` | added | Retain direct protocol/grants; adapt native lifecycle, storage, usage, workspace and review |
| `backend/internal/service/apiproviders/workspace.go` | added | Retain direct protocol/grants; adapt native lifecycle, storage, usage, workspace and review |
| `backend/internal/service/apiproviders/workspace_test.go` | added | Retain direct protocol/grants; adapt native lifecycle, storage, usage, workspace and review |
| `frontend/src/renderer/components/APIProviderSettings.test.tsx` | added | Retain direct protocol/grants; adapt native lifecycle, storage, usage, workspace and review |
| `frontend/src/renderer/components/APIProviderSettings.tsx` | added | Retain direct protocol/grants; adapt native lifecycle, storage, usage, workspace and review |
| `frontend/src/renderer/lib/api-repository.test.ts` | added | Retain direct protocol/grants; adapt native lifecycle, storage, usage, workspace and review |
| `frontend/src/renderer/lib/api-repository.ts` | added | Retain direct protocol/grants; adapt native lifecycle, storage, usage, workspace and review |

## 05 Workforce, project identity and binding

| Path | Change | Proposed disposition |
|---|---|---|
| `backend/internal/domain/projectconfig.go` | modified | Retain global definition/scoped binding; adapt native project persistence and roster |
| `backend/internal/domain/team_member.go` | added | Retain global definition/scoped binding; adapt native project persistence and roster |
| `backend/internal/httpd/controllers/workforce.go` | added | Retain global definition/scoped binding; adapt native project persistence and roster |
| `backend/internal/httpd/controllers/workforce_test.go` | added | Retain global definition/scoped binding; adapt native project persistence and roster |
| `backend/internal/service/project/service.go` | modified | Retain global definition/scoped binding; adapt native project persistence and roster |
| `backend/internal/service/project/service_test.go` | modified | Retain global definition/scoped binding; adapt native project persistence and roster |
| `backend/internal/storage/sqlite/store/project_identity_store.go` | modified | Retain global definition/scoped binding; adapt native project persistence and roster |
| `backend/internal/storage/sqlite/store/project_identity_store_test.go` | modified | Retain global definition/scoped binding; adapt native project persistence and roster |
| `backend/internal/teamidentity/binding.go` | added | Retain global definition/scoped binding; adapt native project persistence and roster |
| `backend/internal/teamidentity/binding_test.go` | added | Retain global definition/scoped binding; adapt native project persistence and roster |
| `backend/internal/teamidentity/knowledge.go` | added | Retain global definition/scoped binding; adapt native project persistence and roster |
| `backend/internal/teamidentity/message.go` | added | Retain global definition/scoped binding; adapt native project persistence and roster |
| `backend/internal/teamidentity/message_test.go` | added | Retain global definition/scoped binding; adapt native project persistence and roster |
| `frontend/src/renderer/components/GlobalWorkforce.test.tsx` | added | Retain global definition/scoped binding; adapt native project persistence and roster |
| `frontend/src/renderer/components/GlobalWorkforce.tsx` | added | Retain global definition/scoped binding; adapt native project persistence and roster |
| `frontend/src/renderer/components/ProjectTeamRoster.test.tsx` | added | Retain global definition/scoped binding; adapt native project persistence and roster |
| `frontend/src/renderer/components/ProjectTeamRoster.tsx` | added | Retain global definition/scoped binding; adapt native project persistence and roster |
| `frontend/src/renderer/lib/workforce-routing.test.ts` | added | Retain global definition/scoped binding; adapt native project persistence and roster |
| `frontend/src/renderer/lib/workforce-routing.ts` | added | Retain global definition/scoped binding; adapt native project persistence and roster |

## 06 Workflow and native delegation

| Path | Change | Proposed disposition |
|---|---|---|
| `backend/internal/httpd/controllers/team_workflow.go` | added | Adapt native dispatch and bounded collaboration; retire duplicate lifecycle after parity |
| `backend/internal/httpd/controllers/team_workflow_probe_test.go` | added | Adapt native dispatch and bounded collaboration; retire duplicate lifecycle after parity |
| `backend/internal/mcpserver/orchestration.go` | modified | Reuse native lifecycle/worktrees/spawn; reconcile fork binding and safety extensions |
| `backend/internal/ports/session.go` | modified | Reuse native lifecycle/worktrees/spawn; reconcile fork binding and safety extensions |
| `backend/internal/service/chat/team_workflow.go` | added | Adapt native dispatch and bounded collaboration; retire duplicate lifecycle after parity |
| `backend/internal/service/chat/team_workflow_context_test.go` | added | Adapt native dispatch and bounded collaboration; retire duplicate lifecycle after parity |
| `backend/internal/service/session/delegation.go` | modified | Reuse native lifecycle/worktrees/spawn; reconcile fork binding and safety extensions |
| `backend/internal/service/session/delegation_test.go` | modified | Reuse native lifecycle/worktrees/spawn; reconcile fork binding and safety extensions |
| `backend/internal/session_manager/attribution.go` | modified | Reuse native lifecycle/worktrees/spawn; reconcile fork binding and safety extensions |
| `backend/internal/session_manager/attribution_test.go` | modified | Reuse native lifecycle/worktrees/spawn; reconcile fork binding and safety extensions |
| `backend/internal/session_manager/chat_spawn.go` | modified | Reuse native lifecycle/worktrees/spawn; reconcile fork binding and safety extensions |
| `backend/internal/session_manager/chat_spawn_test.go` | modified | Reuse native lifecycle/worktrees/spawn; reconcile fork binding and safety extensions |
| `backend/internal/session_manager/manager.go` | modified | Reuse native lifecycle/worktrees/spawn; reconcile fork binding and safety extensions |
| `backend/internal/session_manager/manager_test.go` | modified | Reuse native lifecycle/worktrees/spawn; reconcile fork binding and safety extensions |
| `backend/internal/session_manager/provision_test.go` | modified | Reuse native lifecycle/worktrees/spawn; reconcile fork binding and safety extensions |
| `backend/internal/session_manager/subagent_test.go` | modified | Reuse native lifecycle/worktrees/spawn; reconcile fork binding and safety extensions |
| `backend/internal/session_manager/task_naming.go` | modified | Reuse native lifecycle/worktrees/spawn; reconcile fork binding and safety extensions |
| `backend/internal/session_manager/team_subscription_test.go` | added | Reuse native lifecycle/worktrees/spawn; reconcile fork binding and safety extensions |
| `backend/internal/skillassets/using-ao/commands/spawn.md` | modified | Reuse native lifecycle/worktrees/spawn; reconcile fork binding and safety extensions |
| `frontend/src/renderer/components/ProjectTeamWorkflow.test.tsx` | added | Adapt native dispatch and bounded collaboration; retire duplicate lifecycle after parity |
| `frontend/src/renderer/components/ProjectTeamWorkflow.tsx` | added | Adapt native dispatch and bounded collaboration; retire duplicate lifecycle after parity |
| `frontend/src/renderer/lib/team-workflow-initialization.test.ts` | added | Adapt native dispatch and bounded collaboration; retire duplicate lifecycle after parity |
| `frontend/src/renderer/lib/team-workflow-initialization.ts` | added | Adapt native dispatch and bounded collaboration; retire duplicate lifecycle after parity |

## 07 Native chat, queue, handoff and receipt projection

| Path | Change | Proposed disposition |
|---|---|---|
| backend/internal/adapters/chatdriver/codexappserver/conversation.go (moved upstream to `backend/pkg/chatdriver/codexappserver/conversation.go`) | modified | Reuse native chat/queue/handoff; preserve scoped group/DM and capability guards |
| backend/internal/adapters/chatdriver/codexappserver/driver.go (moved upstream to `backend/pkg/chatdriver/codexappserver/driver.go`) | modified | Reuse native chat/queue/handoff; preserve scoped group/DM and capability guards |
| backend/internal/adapters/chatdriver/codexappserver/driver_test.go (moved upstream to `backend/pkg/chatdriver/codexappserver/driver_test.go`) | modified | Reuse native chat/queue/handoff; preserve scoped group/DM and capability guards |
| `backend/internal/httpd/controllers/conversations.go` | modified | Reuse native chat/queue/handoff; preserve scoped group/DM and capability guards |
| `backend/internal/ports/chat.go` | modified | Reuse native chat/queue/handoff; preserve scoped group/DM and capability guards |
| `backend/internal/service/chat/batch.go` | modified | Reuse native chat/queue/handoff; preserve scoped group/DM and capability guards |
| `backend/internal/service/chat/controller.go` | modified | Reuse native chat/queue/handoff; preserve scoped group/DM and capability guards |
| `backend/internal/service/chat/service.go` | modified | Reuse native chat/queue/handoff; preserve scoped group/DM and capability guards |
| `backend/internal/service/chat/team_message.go` | added | Reuse native chat/queue/handoff; preserve scoped group/DM and capability guards |
| `backend/internal/service/chat/team_message_test.go` | added | Reuse native chat/queue/handoff; preserve scoped group/DM and capability guards |
| `frontend/src/renderer/lib/team-continuity.test.ts` | added | Reuse native chat/queue/handoff; preserve scoped group/DM and capability guards |
| `frontend/src/renderer/lib/team-continuity.ts` | added | Reuse native chat/queue/handoff; preserve scoped group/DM and capability guards |

## 08 Provider/model/effort configuration and routing

| Path | Change | Proposed disposition |
|---|---|---|
| `backend/internal/domain/agentconfig.go` | modified | Adapt native capabilities/account/settings; unify resolver and policy |
| `backend/internal/domain/agentconfig_test.go` | modified | Adapt native capabilities/account/settings; unify resolver and policy |
| `backend/internal/domain/harness.go` | modified | Adapt native capabilities/account/settings; unify resolver and policy |
| `backend/internal/harnessendpoint/detect.go` | modified | Adapt native capabilities/account/settings; unify resolver and policy |
| `backend/internal/harnessendpoint/detect_test.go` | modified | Adapt native capabilities/account/settings; unify resolver and policy |
| `backend/internal/service/agentaccounts/service.go` | modified | Adapt native capabilities/account/settings; unify resolver and policy |
| `frontend/src/renderer/components/ProjectTeamRouting.tsx` | added | Adapt native capabilities/account/settings; unify resolver and policy |
| `frontend/src/renderer/components/TeamExecutionPolicy.tsx` | added | Adapt native capabilities/account/settings; unify resolver and policy |
| `frontend/src/renderer/components/chat/TurnSettingsBar.test.tsx` | modified | Adapt native capabilities/account/settings; unify resolver and policy |
| `frontend/src/renderer/components/chat/TurnSettingsBar.tsx` | modified | Adapt native capabilities/account/settings; unify resolver and policy |
| `frontend/src/renderer/components/settings/harness/CustomEndpointMethod.test.tsx` | modified | Adapt native capabilities/account/settings; unify resolver and policy |
| `frontend/src/renderer/components/settings/harness/CustomEndpointMethod.tsx` | modified | Adapt native capabilities/account/settings; unify resolver and policy |
| `frontend/src/renderer/components/settings/harness/HarnessLoginPanel.test.tsx` | modified | Adapt native capabilities/account/settings; unify resolver and policy |
| `frontend/src/renderer/components/settings/harness/HarnessLoginPanel.tsx` | modified | Adapt native capabilities/account/settings; unify resolver and policy |
| `frontend/src/renderer/lib/execution-routing-acp.test.ts` | added | Adapt native capabilities/account/settings; unify resolver and policy |
| `frontend/src/renderer/lib/execution-routing.test.ts` | added | Adapt native capabilities/account/settings; unify resolver and policy |
| `frontend/src/renderer/lib/execution-routing.ts` | added | Adapt native capabilities/account/settings; unify resolver and policy |
| `frontend/src/renderer/lib/team-routing.test.ts` | added | Adapt native capabilities/account/settings; unify resolver and policy |
| `frontend/src/renderer/lib/team-routing.ts` | added | Adapt native capabilities/account/settings; unify resolver and policy |

## 09 Memory and scoped knowledge/MCP

| Path | Change | Proposed disposition |
|---|---|---|
| `backend/internal/mcpserver/catalog.go` | modified | Adapt native memory or MCP; retain scope and knowledge graph |
| `backend/internal/mcpserver/catalog_test.go` | modified | Adapt native memory or MCP; retain scope and knowledge graph |
| `backend/internal/mcpserver/outputs.go` | modified | Adapt native memory or MCP; retain scope and knowledge graph |
| `backend/internal/mcpserver/relay_test.go` | modified | Adapt native memory or MCP; retain scope and knowledge graph |
| `backend/internal/service/session/memory_files.go` | modified | Adapt native memory or MCP; retain scope and knowledge graph |
| `backend/internal/service/session/memory_files_test.go` | modified | Adapt native memory or MCP; retain scope and knowledge graph |

## 10 Usage, reporting and accounting

| Path | Change | Proposed disposition |
|---|---|---|
| `frontend/src/renderer/components/ProjectTeamUsage.tsx` | added | Reuse native reporting; retain agent grouping and adapt API receipt ingestion |
| `frontend/src/renderer/components/usage/UsageSpend.tsx` | modified | Reuse native reporting; retain agent grouping and adapt API receipt ingestion |
| `frontend/src/renderer/lib/usage-report.test.ts` | modified | Reuse native reporting; retain agent grouping and adapt API receipt ingestion |
| `frontend/src/renderer/lib/usage-report.ts` | modified | Reuse native reporting; retain agent grouping and adapt API receipt ingestion |

## 11 Shared desktop UI and navigation

| Path | Change | Proposed disposition |
|---|---|---|
| `frontend/src/renderer/components/ProjectSettingsEditor.tsx` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/components/ProjectSettingsForm.test.tsx` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/components/ProjectSettingsForm.tsx` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/components/ProjectTeamChat.test.tsx` | added | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/components/ProjectTeamChat.tsx` | added | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/components/ProjectTeamSidebarLink.tsx` | added | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/components/ProjectTeamWorkspace.tsx` | added | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/components/SettingsDialog.tsx` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/components/Sidebar.test.tsx` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/components/Sidebar.tsx` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/components/SidebarV2.tsx` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/components/TitlebarNav.test.tsx` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/components/TitlebarNav.tsx` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/components/chat/ChatWorkspace.tsx` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/components/projectbots/NewOrchestratorAgent.tsx` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/components/projectbots/NewOrchestratorOnboarding.test.tsx` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/components/settings/settingsCatalog.tsx` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/i18n/de.json` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/i18n/en.json` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/i18n/es.json` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/i18n/fr.json` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/i18n/ja.json` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/i18n/ko.json` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/i18n/pt-BR.json` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/i18n/ru.json` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/i18n/tr.json` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/i18n/zh-CN.json` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/lib/mock-data.ts` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/router.tsx` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/routes/_shell.projects.$projectId.tsx` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |
| `frontend/src/renderer/stores/ui-store.ts` | modified | Adapt native UI, preserve compact group chat/DM; reconcile translations |

## 12 Native workspace, review, terminal and inspector

| Path | Change | Proposed disposition |
|---|---|---|
| `backend/internal/adapters/reviewer/codex/codex.go` | modified | Reuse native surface and safety; retain only proven necessary fork fixes |
| `backend/internal/adapters/reviewer/codex/codex_test.go` | modified | Reuse native surface and safety; retain only proven necessary fork fixes |
| `backend/internal/adapters/workspace/gitworktree/commands.go` | modified | Reuse native surface and safety; retain only proven necessary fork fixes |
| `backend/internal/adapters/workspace/gitworktree/workspace_integration_test.go` | modified | Reuse native surface and safety; retain only proven necessary fork fixes |
| `backend/internal/adapters/workspace/gitworktree/workspace_test.go` | modified | Reuse native surface and safety; retain only proven necessary fork fixes |
| `frontend/src/renderer/components/SessionFileExplorer.test.tsx` | modified | Reuse native surface and safety; retain only proven necessary fork fixes |
| `frontend/src/renderer/components/SessionFileExplorer.tsx` | modified | Reuse native surface and safety; retain only proven necessary fork fixes |
| `frontend/src/renderer/components/SessionView.tsx` | modified | Reuse native surface and safety; retain only proven necessary fork fixes |
| `frontend/src/renderer/components/TerminalPane.test.tsx` | modified | Reuse native surface and safety; retain only proven necessary fork fixes |
| `frontend/src/renderer/components/TerminalPane.tsx` | modified | Reuse native surface and safety; retain only proven necessary fork fixes |
| `frontend/src/renderer/components/XtermTerminal.test.tsx` | modified | Reuse native surface and safety; retain only proven necessary fork fixes |
| `frontend/src/renderer/components/XtermTerminal.tsx` | modified | Reuse native surface and safety; retain only proven necessary fork fixes |
| frontend/src/renderer/components/cloud-workspace/CloudWorkspaceExplorer.test.tsx (removed upstream; historical path) | modified | Reuse native surface and safety; retain only proven necessary fork fixes |
| `frontend/src/renderer/components/diffs/SelectionAskButton.test.tsx` | modified | Reuse native surface and safety; retain only proven necessary fork fixes |
| `frontend/src/renderer/components/diffs/SelectionAskButton.tsx` | modified | Reuse native surface and safety; retain only proven necessary fork fixes |
| `frontend/src/renderer/components/diffs/useCodeSelection.test.ts` | modified | Reuse native surface and safety; retain only proven necessary fork fixes |
| `frontend/src/renderer/components/diffs/useCodeSelection.ts` | modified | Reuse native surface and safety; retain only proven necessary fork fixes |
| `frontend/src/renderer/hooks/useRememberProjectPermissions.test.tsx` | modified | Reuse native surface and safety; retain only proven necessary fork fixes |
| `frontend/src/renderer/hooks/useRememberProjectPermissions.ts` | modified | Reuse native surface and safety; retain only proven necessary fork fixes |
| `frontend/src/renderer/hooks/useSessionScmSummary.preview.test.ts` | added | Reuse native surface and safety; retain only proven necessary fork fixes |
| `frontend/src/renderer/hooks/useSessionScmSummary.ts` | modified | Reuse native surface and safety; retain only proven necessary fork fixes |
| `frontend/src/renderer/hooks/useSessionWorkspaceFiles.ts` | modified | Reuse native surface and safety; retain only proven necessary fork fixes |

## 13 Local security, runtime and attribution

| Path | Change | Proposed disposition |
|---|---|---|
| `backend/internal/adapters/agent/codex/codex.go` | modified | Reconcile upstream hardening; retain fail-closed local behavior |
| `backend/internal/adapters/agent/codex/codex_test.go` | modified | Reconcile upstream hardening; retain fail-closed local behavior |
| `backend/internal/adapters/agent/codex/hooks.go` | modified | Reconcile upstream hardening; retain fail-closed local behavior |
| `backend/internal/attribution/hook.sh` | modified | Reconcile upstream hardening; retain fail-closed local behavior |
| `backend/internal/attribution/hooks.go` | modified | Reconcile upstream hardening; retain fail-closed local behavior |
| `backend/internal/attribution/hooks_test.go` | modified | Reconcile upstream hardening; retain fail-closed local behavior |
| `backend/internal/daemon/daemon.go` | modified | Reconcile upstream hardening; retain fail-closed local behavior |
| `backend/internal/daemon/supervisor/listen_unix.go` | modified | Reconcile upstream hardening; retain fail-closed local behavior |
| `backend/internal/daemon/supervisor/listen_unix_test.go` | modified | Reconcile upstream hardening; retain fail-closed local behavior |
| `backend/internal/httpd/lan_listener.go` | modified | Reconcile upstream hardening; retain fail-closed local behavior |
| `backend/internal/httpd/lan_listener_test.go` | modified | Reconcile upstream hardening; retain fail-closed local behavior |
| `backend/internal/httpd/server.go` | modified | Reconcile upstream hardening; retain fail-closed local behavior |
| `backend/internal/httpd/server_test.go` | modified | Reconcile upstream hardening; retain fail-closed local behavior |
| `backend/internal/httpd/worker_guard.go` | modified | Reconcile upstream hardening; retain fail-closed local behavior |
| `backend/internal/httpd/worker_guard_test.go` | modified | Reconcile upstream hardening; retain fail-closed local behavior |
| `backend/pkg/agentruntime/command.go` | modified | Reconcile upstream hardening; retain fail-closed local behavior |
| `backend/pkg/agentruntime/command_test.go` | modified | Reconcile upstream hardening; retain fail-closed local behavior |

## 14 Shared API contracts and service integration

| Path | Change | Proposed disposition |
|---|---|---|
| `backend/internal/domain/session.go` | modified | Adapt existing service/controller/schema; retain compatibility and generated types |
| `backend/internal/httpd/api.go` | modified | Adapt existing service/controller/schema; retain compatibility and generated types |
| `backend/internal/httpd/apispec/openapi.yaml` | modified | Adapt existing service/controller/schema; retain compatibility and generated types |
| `backend/internal/httpd/apispec/specgen/build.go` | modified | Adapt existing service/controller/schema; retain compatibility and generated types |
| `backend/internal/httpd/controllers/dto.go` | modified | Adapt existing service/controller/schema; retain compatibility and generated types |
| `backend/internal/httpd/controllers/projects.go` | modified | Adapt existing service/controller/schema; retain compatibility and generated types |
| `backend/internal/httpd/controllers/sessions.go` | modified | Adapt existing service/controller/schema; retain compatibility and generated types |
| `backend/internal/httpd/controllers/sessions_test.go` | modified | Adapt existing service/controller/schema; retain compatibility and generated types |
| `backend/internal/httpd/controllers/settings.go` | modified | Adapt existing service/controller/schema; retain compatibility and generated types |
| `backend/internal/service/session/service.go` | modified | Adapt existing service/controller/schema; retain compatibility and generated types |
| `frontend/src/api/schema.ts` | modified | Adapt existing service/controller/schema; retain compatibility and generated types |

## 15 Existing upstream regression/compatibility fixes

| Path | Change | Proposed disposition |
|---|---|---|
| `backend/internal/cli/doctor_test.go` | modified | Recheck upstream before keeping; no separate feature |
| `backend/internal/devices/leasestore_test.go` | modified | Recheck upstream before keeping; no separate feature |
| `backend/internal/devices/service_test.go` | modified | Recheck upstream before keeping; no separate feature |
| `backend/internal/service/dictation/service_test.go` | modified | Recheck upstream before keeping; no separate feature |
| `frontend/src/renderer/components/HarnessUpdateNotice.test.tsx` | modified | Recheck upstream before keeping; no separate feature |

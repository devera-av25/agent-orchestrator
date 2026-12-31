import type { components } from "../../api/schema";
import { apiClient, apiErrorMessage } from "./api-client";
import { applyExecutionRoute, chooseExecutionAccount, resolveDaemonExecutionPolicy, policyProvider, type ExecutionPolicy } from "./execution-routing";
import { safeTeamSettings } from "./team-routing";
import { nativeSubscription, subscriptionAccount, subscriptionBindingAllowed, teamHarnessForProvider, teamProviderForHarness, type WorkforceMember } from "./workforce-routing";

type Account = components["schemas"]["AgentAccountResponse"];
type Session = components["schemas"]["ControllersSessionView"];
export type WorkflowParticipant = { member: WorkforceMember; session?: Session; accountId?: string };
export function workflowAccounts(accounts: Account[], mixed: boolean) {
	return accounts.filter(a => subscriptionAccount(a) && (mixed || a.provider === "codex"));
}
export function defaultWorkflowAccount(accounts: Account[]) {
	return accounts.find(a => a.provider === "codex" && a.default) ?? accounts.find(a => a.provider === "codex") ?? accounts.find(a => a.default) ?? accounts[0];
}
export function workflowSessionEligible(s: Session, project: string, mixed: boolean) {
	return s.projectId === project && s.mode === "chat" && !s.isTerminated && !s.hibernatedAt &&
		s.provisionState !== "failed" && s.provisionState !== "provisioning" &&
		(s.harness === "codex" || (mixed && Boolean(teamProviderForHarness(s.harness))));
}

/** Called only after explicit Start. No model messages, retries of model turns,
 * account fallback, or mutation of another project's roster. */
export async function initializeWorkflow(projectId: string, participants: WorkflowParticipant[], runId: string, mixed: boolean, onProject: (project: components["schemas"]["Project"]) => void, launchIds: string[], goal?: string, disabledModels?: Record<string,string[]>) {
	const fail = (message: string): never => { throw new Error(message); };
	if (participants.length < 2 || participants.length > 6 || (mixed && participants.length < 3) || new Set(participants.map(p => p.member.id)).size !== participants.length || launchIds.length !== participants.length) fail("Choose two to six distinct identities (at least three for implementation).");
	const [project, accounts, listed] = await Promise.all([
		apiClient.GET("/api/v1/projects/{id}", {params:{path:{id:projectId}}}),
		apiClient.GET("/api/v1/agents/accounts", {params:{query:{cached:true}}}),
		apiClient.GET("/api/v1/sessions", {params:{query:{project:projectId,kind:"worker"}}}),
	]);
	const p = project.data?.status === "ok" ? project.data.project : undefined;
	if (project.error || !p || "resolveError" in p || p.id !== projectId || accounts.error || !accounts.data || listed.error || !listed.data) throw new Error("Project or account inventory unavailable.");
	const accountList = accounts.data.accounts;
	const sessionList = listed.data.sessions;
	const roster = [...(p.config?.teamMembers ?? [])];
	const policies = goal===undefined?participants.map(()=>({} as ExecutionPolicy)):await Promise.all(participants.map(p=>resolveDaemonExecutionPolicy(projectId,p.member.id)));
 const plans = participants.map((participant, stage) => {
		const allowMixed = stage === 1 && mixed;
		const policy: ExecutionPolicy = policies[stage];
		const locked = policyProvider(policy);
		const existing = roster.find(m => m.id === participant.member.id);
		if (existing?.archived || (!existing && roster.some(m => m.name.toLowerCase() === participant.member.name.toLowerCase()))) fail("Project identity changed. Refresh the plan.");
		if (!existing) roster.push(participant.member);
		if (participant.session) {
			const session = sessionList.find(s => s.id === participant.session?.id);
			if (!session || session.teamMemberId !== participant.member.id || !workflowSessionEligible(session,projectId,allowMixed)) throw new Error("Selected conversation no longer eligible.");
			if (locked && teamProviderForHarness(session.harness)!==locked) fail("Locked provider requires a matching native conversation.");
			return {session, member:participant.member, account:undefined, policy};
		}
		const eligible = workflowAccounts(accountList, allowMixed);
		const account = chooseExecutionAccount(eligible,policy,undefined,participant.accountId);
		if (!account) throw new Error("A verified subscription account is required for each new conversation.");
		return {session:undefined, member:participant.member, account, policy};
	});
	if (roster.length > 32) fail("Project team capacity exceeded.");
	if (roster.length !== (p.config?.teamMembers ?? []).length) {
		const saved = await apiClient.PUT("/api/v1/projects/{id}/config", {params:{path:{id:projectId}},body:{baseRevision:p.configRevision,config:{...p.config,teamMembers:roster}}});
		if (saved.error || !saved.data?.project) throw new Error(apiErrorMessage(saved.error,"Could not bind project team."));
		onProject(saved.data.project);
	}
	const ids: string[] = [];
	for (const [stage, plan] of plans.entries()) {
		const account = plan.account;
		const provider = account ? teamProviderForHarness(account.provider === "claude" ? "claude-code" : account.provider) : teamProviderForHarness(plan.session?.harness ?? "");
		if (!provider) throw new Error("Unsupported provider.");
		let id = plan.session?.id;
		if (!id && account) {
			// Delegate deduplication uses a persistent client UUID per stage.
			const created = await apiClient.POST("/api/v1/orchestrators/delegate", {body:{projectId,brief:"",teamMemberId:plan.member.id,clientRequestId:launchIds[stage],agent:teamHarnessForProvider(provider),mode:"chat",approvalMode:"accept-edits",accountId:account.id}});
			if (created.error || !created.data?.workerId) throw new Error(apiErrorMessage(created.error,"Conversation initialization failed."));
			id = created.data.workerId;
		}
		if (!id || ids.includes(id)) throw new Error("Invalid conversation identity.");
		const path = {sessionId:id};
		let ready: components["schemas"]["ConversationSnapshotResponse"] | undefined;
		let resumed = false;
		for (let attempt = 0; attempt < 45; attempt++) {
			const fresh = await apiClient.GET("/api/v1/sessions/{sessionId}/conversation", {params:{path,query:{limit:1}}});
			if (!fresh.error && fresh.data?.sessionId === id) {
				if (fresh.data.controller === "busy") throw new Error("Selected conversation is busy.");
				if (fresh.data.controller === "ready") { ready = fresh.data; break; }
				if (fresh.data.controller === "stopped" && plan.session && !resumed) {
					const response = await apiClient.POST("/api/v1/sessions/{sessionId}/resume-agent",{params:{path}});
					if (response.error) throw new Error(apiErrorMessage(response.error,"Could not resume conversation."));
					resumed = true;
				}
			}
			await new Promise(resolve => setTimeout(resolve,1000));
		}
		if (!ready || !safeTeamSettings(ready.settings)) throw new Error("Conversation is not ready with safe team settings.");
		if (account || provider !== "codex" || !nativeSubscription(ready)) {
			const [binding, current] = await Promise.all([
				apiClient.GET("/api/v1/agents/accounts/sessions/{sessionId}",{params:{path}}),
				apiClient.GET("/api/v1/agents/accounts",{params:{query:{cached:true}}}),
			]);
			if (binding.error || current.error || (account && binding.data?.[provider] !== account.id) ||
				!subscriptionBindingAllowed(ready,binding.data?.[provider],current.data?.accounts??[],provider)) throw new Error("Subscription binding could not be verified.");
		}
		const bound = await apiClient.GET("/api/v1/sessions",{params:{query:{project:projectId,kind:"worker"}}});
		const actual = bound.data?.sessions.find(s=>s.id===id);
		if (bound.error || !actual || actual.teamMemberId !== plan.member.id || actual.harness !== teamHarnessForProvider(provider) || !workflowSessionEligible(actual,projectId,stage===1&&mixed)) throw new Error("Initialized conversation belongs to an unexpected project or identity.");
		if(goal!==undefined) await applyExecutionRoute(id,provider,goal,plan.policy,ready,disabledModels?.[teamHarnessForProvider(provider)]??[]);
		ids.push(id);
	}
	return {id:runId, architect:ids[0],developer:ids[1],reviewer:ids[ids.length-1], ...(ids.length!==3 ? {participants:ids} : {})};
}

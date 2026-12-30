import type { components } from "../../api/schema";
import { classifyTeamTask, routeSettingsMatch, safeTeamSettings, type NativeTeamModel, type TeamSettings } from "./team-routing";
import { subscriptionAccount, type TeamProvider } from "./workforce-routing";
import { apiClient } from "./api-client";

export type ExecutionPolicy = {
	// Absence means Dynamic. A model lock is scoped to its provider.
	provider?: TeamProvider;
	model?: { provider: TeamProvider; id: string };
	effort?: string;
};
// undefined = Inherit, null = explicitly Dynamic, value = Locked.
export type ExecutionPolicyOverride = {
	[K in keyof ExecutionPolicy]?: ExecutionPolicy[K] | null;
};
type Account = components["schemas"]["AgentAccountResponse"];
const providers = ["codex", "claude", "agy"];
const legacyKey = (project: string, member: string) => "ao.team.execution.v1:" + JSON.stringify([project, member]);
const key = (project: string, member: string) => "ao.team.execution.v2:" + JSON.stringify([project, member]);
const workforceKey = "ao.team.execution.v2:workforce";

function parsePolicy(raw: string, legacy = false): ExecutionPolicyOverride {
	const p = JSON.parse(raw) as ExecutionPolicyOverride;
	// Fail closed for corrupted persisted locks instead of silently unlocking.
	if (!p || typeof p !== "object" || Array.isArray(p) ||
		(p.provider !== undefined && !(p.provider === null && !legacy) && !providers.includes(p.provider as string)) ||
		(p.model !== undefined && !(p.model === null && !legacy) && (!p.model || !providers.includes(p.model.provider) || typeof p.model.id !== "string" || !p.model.id || p.model.id === "default")) ||
		(p.effort !== undefined && !(p.effort === null && !legacy) && (typeof p.effort !== "string" || !p.effort))) throw new Error("Invalid saved execution policy.");
	// V1 saved whole scopes: missing fields were explicitly Dynamic, not Inherit.
	return legacy ? {provider:p.provider??null,model:p.model??null,effort:p.effort??null} : p;
}
export function readWorkforceExecutionPolicy(): ExecutionPolicyOverride {
	const raw = localStorage.getItem(workforceKey);
	return raw === null ? {} : parsePolicy(raw);
}
export function saveWorkforceExecutionPolicy(policy: ExecutionPolicyOverride) {
	localStorage.setItem(workforceKey, JSON.stringify(policy));
}
export function readExecutionPolicy(project: string, member: string): ExecutionPolicyOverride {
	const raw = localStorage.getItem(key(project, member));
	if (raw !== null) return parsePolicy(raw);
	const legacy = localStorage.getItem(legacyKey(project, member));
	return legacy === null ? {} : parsePolicy(legacy, true);
}
export function mergeExecutionPolicies(...layers: ExecutionPolicyOverride[]): ExecutionPolicy {
	const result: ExecutionPolicy = {};
	for (const layer of layers) {
		if (layer.provider !== undefined) { if (layer.provider === null) delete result.provider; else result.provider=layer.provider; }
		if (layer.model !== undefined) { if (layer.model === null) delete result.model; else result.model=layer.model; }
		if (layer.effort !== undefined) { if (layer.effort === null) delete result.effort; else result.effort=layer.effort; }
	}
	return result;
}
export function effectiveExecutionPolicy(project: string, member: string, message: ExecutionPolicyOverride = {}): ExecutionPolicy {
	return mergeExecutionPolicies(readWorkforceExecutionPolicy(), readExecutionPolicy("",member),
		project ? readExecutionPolicy(project,member) : {}, message);
}
export function saveExecutionPolicy(project: string, member: string, policy: ExecutionPolicyOverride) {
	localStorage.setItem(key(project, member), JSON.stringify(policy));
}
export function clearExecutionPolicy(project: string, member: string) {
	// A V2 empty scope deliberately shadows the old V1 entry after reset.
	saveExecutionPolicy(project, member, {});
}
export function policyProvider(policy: ExecutionPolicy): TeamProvider | undefined {
	if (policy.provider && policy.model && policy.provider !== policy.model.provider) throw new Error("Locked provider and model conflict.");
	return policy.provider ?? policy.model?.provider;
}
export function chooseExecutionAccount(accounts: Account[], policy: ExecutionPolicy, explicitProvider?: TeamProvider, accountId?: string) {
	const locked = policyProvider(policy);
	if (locked && explicitProvider && locked !== explicitProvider) throw new Error("Provider override conflicts with execution lock.");
	const eligible = accounts.filter(a => subscriptionAccount(a) && (!(locked ?? explicitProvider) || a.provider === (locked ?? explicitProvider)));
	// Prefer the eligible subscription with most remaining reported headroom.
	// Unknown quotas are not treated as unlimited, and no paid fallback exists.
	const headroom = (a: Account) => a.limits?.windows?.length ? 100 - Math.max(...a.limits.windows.map(w => w.resetsAt && Date.parse(w.resetsAt) <= Date.now() ? 0 : w.usedPercent)) : -1;
	return accountId ? eligible.find(a => a.id === accountId) : [...eligible].sort((a,b) => headroom(b)-headroom(a) || Number(b.default)-Number(a.default) || Number(b.provider==="codex")-Number(a.provider==="codex") || a.id.localeCompare(b.id))[0];
}
const light = (id: string) => /(?:^|[-./_])(mini|nano|flash|haiku|lite|spark)(?:$|[-./_\d])/i.test(id);
export function resolveExecutionRoute(text: string, provider: TeamProvider, models: NativeTeamModel[], settings: TeamSettings, policy: ExecutionPolicy) {
	const locked = policyProvider(policy);
	if (locked && locked !== provider) throw new Error("Locked provider requires a matching native conversation.");
	const complexity = classifyTeamTask(text.replace(/^[A-Z][A-Z0-9-]{3,48}:\s*/,"").replace(/\b(?:do not|don.t|never) (?:modify|edit|change|write|delete) (?:any )?files\b[.!]?/gi,""));
	const eligible = models.filter(m => m.id !== "default" && (!policy.model || m.id === policy.model.id) && (!policy.effort || m.efforts?.includes(policy.effort)));
	const current = eligible.find(m => m.id === settings.model);
	const preferred = eligible.find(m => m.default);
	const model = policy.model ? eligible[0] : complexity === "simple"
		? eligible.find(m => light(m.id)) ?? preferred ?? current ?? eligible[0]
		: (preferred && !light(preferred.id) ? preferred : undefined) ?? (current && !light(current.id) ? current : undefined) ?? eligible.find(m => !light(m.id)) ?? preferred ?? current ?? eligible[0];
	if (!model) throw new Error("No advertised model satisfies the execution policy.");
	const efforts = model.efforts ?? [];
	const order = complexity === "simple" ? ["minimal","low","none","medium","high","xhigh","max"] : complexity === "complex" ? ["high","xhigh","max","medium","low","minimal"] : ["medium","high","low","minimal"];
	const effort = policy.effort ?? order.find(e => efforts.includes(e)) ?? (model.defaultEffort && efforts.includes(model.defaultEffort) ? model.defaultEffort : efforts.length ? efforts[complexity==="simple"?0:complexity==="complex"?efforts.length-1:Math.floor(efforts.length/2)] : undefined);
	return {model:model.id, effort, complexity};
}
export async function applyExecutionRoute(sessionId: string, provider: TeamProvider, text: string, policy: ExecutionPolicy, fresh: components["schemas"]["ConversationSnapshotResponse"], disabled: string[]) {
	const path = {sessionId};
	const locked = policyProvider(policy);
	if (locked && locked !== provider) throw new Error("Locked provider requires a matching native conversation.");
	if (!safeTeamSettings(fresh.settings)) throw new Error("Unsafe conversation settings.");
	const {data:catalog,error} = await apiClient.GET("/api/v1/sessions/{sessionId}/conversation/models",{params:{path}});
	if (error || !catalog || !routeSettingsMatch(catalog.selected,fresh.settings)) throw new Error("Live model choices or settings changed.");
	const route = resolveExecutionRoute(text,provider,catalog.models.filter(m=>!disabled.includes(m.id)),fresh.settings,policy);
	const change = route.model !== fresh.settings.model || (route.effort !== undefined && route.effort !== fresh.settings.reasoningEffort);
	// Never mutate the model of an in-flight or queued turn.
	if (change && (fresh.controller !== "ready" || fresh.turns?.some(t=>t.state==="queued"))) throw new Error("Wait for the recipient queue to drain before changing the execution route.");
	if (change) {
		const {data:applied,error:patchError}=await apiClient.PATCH("/api/v1/sessions/{sessionId}/conversation/settings",{params:{path},body:{model:route.model, ...(route.effort!==undefined ? {reasoningEffort:route.effort}:{}),autoCompactWindow:fresh.settings.autoCompactWindow,fastMode:false,planMode:false}});
		if (patchError || !applied || applied.model!==route.model || (route.effort!==undefined && applied.reasoningEffort!==route.effort) || !safeTeamSettings(applied)) throw new Error("Native route was not applied exactly.");
	}
	return route;
}

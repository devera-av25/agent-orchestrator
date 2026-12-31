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
	let model = policy.model ? eligible[0] : complexity === "simple"
		? eligible.find(m => light(m.id)) ?? preferred ?? current ?? eligible[0]
		: (preferred && !light(preferred.id) ? preferred : undefined) ?? (current && !light(current.id) ? current : undefined) ?? eligible.find(m => !light(m.id)) ?? preferred ?? current ?? eligible[0];
	// Older AGY catalogs advertise reasoning as distinct model IDs.
	// Only choose a sibling that actually exists; never synthesize a variant.
	if(provider==="agy" && model && !policy.model && !policy.effort && !model.efforts?.length) {
		const variant = /^(.+)-(minimal|low|medium|high|xhigh)$/.exec(model.id);
		if(variant) {
			const levels=complexity==="simple"?["minimal","low","medium","high","xhigh"]:complexity==="complex"?["high","xhigh","medium","low","minimal"]:["medium","high","low","minimal","xhigh"];
			model=levels.map(level=>eligible.find(m=>m.id===variant[1]+"-"+level&&!m.efforts?.length)).find(Boolean)??model;
		}
	}
	if (!model) {
		const fallback = models.find(m => m.id === "default");
		if (fallback && !policy.model && !policy.effort) return {model:"default",effort:undefined,complexity};
		throw new Error(`${provider}: no advertised model satisfies the execution policy. Check the model and reasoning locks and live provider choices.`);
	}
	const efforts = model.efforts ?? [];
	const order = complexity === "simple" ? ["minimal","low","none","off","medium","high","xhigh","max","adaptive","auto","default"] : complexity === "complex" ? ["high","xhigh","max","medium","low","minimal","adaptive","auto","default"] : ["medium","high","low","minimal","adaptive","auto","default"];
	const effort = policy.effort ?? order.map(e=>efforts.find(value=>value.toLowerCase()===e)).find(Boolean) ?? (model.defaultEffort && efforts.includes(model.defaultEffort) ? model.defaultEffort : efforts.length ? efforts[complexity==="simple"?0:complexity==="complex"?efforts.length-1:Math.floor(efforts.length/2)] : undefined);
	return {model:model.id, effort, complexity};
}
export async function applyExecutionRoute(sessionId: string, provider: TeamProvider, text: string, policy: ExecutionPolicy, fresh: components["schemas"]["ConversationSnapshotResponse"], disabled: string[]) {
	const path = {sessionId};
	const locked = policyProvider(policy);
	if (locked && locked !== provider) throw new Error("Locked provider requires a matching native conversation.");
	if (!safeTeamSettings(fresh.settings)) throw new Error("Unsafe conversation settings.");
	if (provider !== "codex") return applyProviderConfigRoute(sessionId,provider,text,policy,fresh,disabled);
	const {data:catalog,error} = await apiClient.GET("/api/v1/sessions/{sessionId}/conversation/models",{params:{path}});
	if (error || !catalog || !routeSettingsMatch(catalog.selected,fresh.settings)) throw new Error("Live model choices or settings changed.");
	const route = await resolveDaemonRoute(text,provider,catalog.models.filter(m=>!disabled.includes(m.id)),fresh.settings,policy);
	const change = (route.model !== "default" && route.model !== fresh.settings.model) || (route.effort !== undefined && route.effort !== fresh.settings.reasoningEffort);
	// Never mutate the model of an in-flight or queued turn.
	if (change && (fresh.controller !== "ready" || fresh.turns?.some(t=>t.state==="queued"))) throw new Error("Wait for the recipient queue to drain before changing the execution route.");
	if (change) {
		const {data:applied,error:patchError}=await apiClient.PATCH("/api/v1/sessions/{sessionId}/conversation/settings",{params:{path},body:{model:route.model==="default"?fresh.settings.model:route.model, ...(route.effort!==undefined ? {reasoningEffort:route.effort}:{}),autoCompactWindow:fresh.settings.autoCompactWindow,fastMode:false,planMode:false}});
		if (patchError || !applied || applied.model!==(route.model==="default"?fresh.settings.model:route.model) || (route.effort!==undefined && applied.reasoningEffort!==route.effort) || !safeTeamSettings(applied)) throw new Error("Native route was not applied exactly.");
	}
	return route;
}

type ConfigOption = components["schemas"]["ConversationConfigOptionResponse"];
type Snapshot = components["schemas"]["ConversationSnapshotResponse"];
const modelOption = (options: ConfigOption[]) => options.find(o=>o.type==="select"&&(o.id==="model"||o.category==="model"));
const effortOption = (options: ConfigOption[]) => options.find(o=>o.type==="select"&&(o.id==="effort"||o.category==="thought_level"||o.id==="thinking_level"||o.id==="thought_level"));
const available = (option?: ConfigOption) => option?.choices.filter(c=>!c.unavailableReason)??[];
const agyVariant = /^(.+)-(minimal|low|medium|high|xhigh)$/;

function providerSettingsMatch(provider: TeamProvider, model: string, nativeEffort: string | undefined, settings: TeamSettings) {
	const effort = provider==="claude" && nativeEffort==="default" ? "" : nativeEffort??"";
	if ((model==="default" || settings.model===model) && (settings.reasoningEffort??"")===effort) return true;
	if (provider!=="agy" || !settings.model || !effort) return false;
	const variant = agyVariant.exec(settings.model);
	return variant?.[1]===model && variant[2]===effort && (!settings.reasoningEffort || settings.reasoningEffort===effort);
}

// ACP effort choices belong to the current model, not the entire catalog.
export function providerConfigModels(options: ConfigOption[], disabled: string[] = []): NativeTeamModel[] {
	const model = modelOption(options);
	const effort = effortOption(options);
	return available(model).filter(c=>!disabled.includes(c.value)).map(c=>({
		id:c.value,displayName:c.name,default:c.value===model?.currentValue,
		...(c.value===model?.currentValue ? {efforts:available(effort).map(e=>e.value),defaultEffort:effort?.currentValue}:{}),
	}));
}

async function applyProviderConfigRoute(sessionId: string, provider: TeamProvider, text: string, policy: ExecutionPolicy, fresh: Snapshot, disabled: string[]) {
	const path = {sessionId};
	const {data,error} = await apiClient.GET("/api/v1/sessions/{sessionId}/conversation/config-options",{params:{path}});
	if(error || !data?.options) throw new Error(`${provider}: live provider model controls unavailable.`);
	let options = data.options;
	const current = modelOption(options)?.currentValue;
	if(!current) throw new Error(`${provider}: no live model selection advertised.`);
	const catalog = providerConfigModels(options,disabled);
	// AGY's installed catalog can use a combined model/level ID while its
	// live ACP model picker exposes the base and a separate thinking control.
	// Preserve the exact meaning of the lock, not a guessed alternative.
	if(provider==="agy" && policy.model && !catalog.some(m=>m.id===policy.model?.id) && !disabled.includes(policy.model.id)) {
		const variant=agyVariant.exec(policy.model.id);
		if(variant && catalog.some(m=>m.id===variant[1])) {
			if(policy.effort && policy.effort!==variant[2]) throw new Error("agy: locked model variant conflicts with locked reasoning.");
			policy={...policy,model:{provider,id:variant[1]},effort:variant[2]};
		}
	}
	// A locked effort alone must not assume that another model supports it.
	const modelPolicy = policy.model ? {...policy,effort:undefined} : policy;
	let route = await resolveDaemonRoute(text,provider,catalog,{model:current},modelPolicy);
	// "default" is a real ACP picker choice (e.g. Claude); retain it only when
	// the provider explicitly offers it and no other eligible model exists.
	const model = route.model;
	const currentEffort = effortOption(options)?.currentValue;
	const mayChange = model !== current || (route.effort !== undefined && route.effort !== currentEffort) || (policy.effort!==undefined && policy.effort!==currentEffort);
	const assertIdle = () => {
		if(fresh.controller!=="ready"||fresh.turns?.some(t=>t.state==="queued"||t.state==="running")) throw new Error("Wait for the recipient queue to drain before changing the execution route.");
	};
	if(mayChange) assertIdle();
	const set = async (configId: string,value: string) => {
		const result = await apiClient.PATCH("/api/v1/sessions/{sessionId}/conversation/config-options/{configId}",{params:{path:{...path,configId}},body:{value}});
		if(result.error||!result.data?.options) throw new Error(`${provider}: native ${configId} selection failed.`);
		return result.data.options;
	};
	// Promptless AGY sessions can expose their real ACP default before AO has
	// saved it. Re-select the advertised current model to persist the settings
	// through the native config endpoint; never guess or bypass confirmation.
	const syncCurrent = provider==="agy" && !mayChange && !providerSettingsMatch(provider,model,currentEffort,fresh.settings);
	if(model !== current || syncCurrent) {
		assertIdle();
		options=await set(modelOption(options)!.id,model);
		if(modelOption(options)?.currentValue!==model) throw new Error(`${provider}: native model was not applied exactly.`);
	}
	const live = providerConfigModels(options,disabled).find(m=>m.id===model);
	if(!live) throw new Error(`${provider}: selected model is no longer advertised.`);
	// Recompute from the returned catalog: switching a model may add, remove,
	// or change thinking controls. Never send a Codex effort to an ACP model.
	if(model==="default") {
		if(policy.effort) throw new Error(`${provider}: locked reasoning is not available on the provider default.`);
		route={...route,effort:undefined};
	} else {
		route=await resolveDaemonRoute(text,provider,[live],{model},policy);
	}
	const thinking = effortOption(options);
	if(route.effort!==undefined && route.effort!==thinking?.currentValue) {
		assertIdle();
		if(!thinking || !available(thinking).some(c=>c.value===route.effort)) throw new Error(`${provider}: requested reasoning is not advertised by the selected model.`);
		options=await set(thinking.id,route.effort);
		if(effortOption(options)?.currentValue!==route.effort||modelOption(options)?.currentValue!==model) throw new Error(`${provider}: native reasoning was not applied exactly.`);
	}
	// Re-read durable settings after ACP changes. No message is submitted
	// until the selected model, reasoning and approval mode are confirmed.
	const {data:confirmed,error:readError}=await apiClient.GET("/api/v1/sessions/{sessionId}/conversation",{params:{path,query:{limit:1}}});
	const nativeEffort=effortOption(options)?.currentValue;
	if(readError||!confirmed||confirmed.sessionId!==sessionId||!safeTeamSettings(confirmed.settings)||
		!["ready","busy"].includes(confirmed.controller)||
		!providerSettingsMatch(provider,model,nativeEffort,confirmed.settings)) throw new Error(`${provider}: native route could not be confirmed.`);
	return route;
}

// The daemon is authoritative. Local storage remains a migration/preview
// cache only; a failed daemon request must never silently unlock dispatch.
type WirePolicy = {provider?: string|null; model?: {provider:string;id:string}; effort?:string|null};
type PolicyLayers = {workforce:WirePolicy;member:WirePolicy;project:WirePolicy};
type PolicyResult = {revision:string;layers:PolicyLayers;effective:WirePolicy;conflict:boolean};
function toWire(p: ExecutionPolicyOverride): WirePolicy {
 return {
  ...(p.provider!==undefined?{provider:p.provider??""}:{}),
  ...(p.model!==undefined?{model:p.model??{provider:"",id:""}}:{}),
  ...(p.effort!==undefined?{effort:p.effort??""}:{}),
 };
}
function fromWire(p: WirePolicy): ExecutionPolicyOverride {
 return parsePolicy(JSON.stringify({
  ...(p.provider!==undefined?{provider:p.provider||null}:{}),
  ...(p.model!==undefined?{model:p.model.id?p.model:null}:{}),
  ...(p.effort!==undefined?{effort:p.effort||null}:{}),
 }));
}
export async function daemonExecutionPolicy(project:string,member:string,message:ExecutionPolicyOverride={}, edit?:{scope:"workforce"|"member"|"project";policy:ExecutionPolicyOverride;revision:string}) {
 const legacyPresent={
  workforce:localStorage.getItem(workforceKey)!==null,
  member:Boolean(member&&(localStorage.getItem(key("",member))!==null||localStorage.getItem(legacyKey("",member))!==null)),
  project:Boolean(project&&member&&(localStorage.getItem(key(project,member))!==null||localStorage.getItem(legacyKey(project,member))!==null)),
 };
 const legacy = {
  workforce:toWire(readWorkforceExecutionPolicy()),
  member:member?toWire(readExecutionPolicy("",member)):{},
  project:project&&member?toWire(readExecutionPolicy(project,member)):{},
 };
 const {data,error} = await apiClient.POST("/api/v1/settings/execution-policy",{
  body:{projectId:project,memberId:member,legacy,legacyPresent,message:toWire(message),...(edit?{edit:{...edit,policy:toWire(edit.policy)}}:{})},
 });
 if(error||!data?.revision||!data.layers||!data.effective)throw new Error("Execution policy unavailable or changed. Refresh before retrying.");
 const result:PolicyResult=data;
 const layers={workforce:fromWire(result.layers.workforce),member:fromWire(result.layers.member),project:fromWire(result.layers.project)};
 // Do not manufacture an absent legacy scope from an empty daemon read.
 if(legacyPresent.workforce||Object.keys(layers.workforce).length)saveWorkforceExecutionPolicy(layers.workforce);
 if(member&&(legacyPresent.member||Object.keys(layers.member).length))saveExecutionPolicy("",member,layers.member);
 if(project&&member&&(legacyPresent.project||Object.keys(layers.project).length))saveExecutionPolicy(project,member,layers.project);
 return {revision:result.revision,layers,policy:mergeExecutionPolicies(fromWire(result.effective)),conflict:result.conflict};
}
export async function resolveDaemonExecutionPolicy(project:string,member:string,message:ExecutionPolicyOverride={}) {
 const result=await daemonExecutionPolicy(project,member,message);
 if(result.conflict)throw new Error("Locked provider and model conflict.");
 return result.policy;
}

// A native route is selected by the daemon from the observed live catalog.
// The JS resolver above is retained only for previews and handoff ranking.
export async function resolveDaemonRoute(text:string,provider:TeamProvider,models:NativeTeamModel[],settings:TeamSettings,policy:ExecutionPolicy) {
 const {data,error}=await apiClient.POST("/api/v1/settings/execution-route",{body:{
  provider,text,models:models.map(m=>({id:m.id,default:Boolean(m.default),efforts:m.efforts,defaultEffort:m.defaultEffort})),
  currentModel:settings.model??"",policy:toWire(policy),
 }});
 if(error||!data||!["simple","standard","complex"].includes(data.complexity))throw new Error(provider+": no advertised model satisfies the execution policy. Check the model and reasoning locks and live provider choices.");
 // Never apply an unadvertised result, even if the daemon response is malformed.
 const model=models.find(m=>m.id===data.model);
 if(!model||(data.effort!==undefined&&!model.efforts?.includes(data.effort))||
 (policy.model&&policy.model.id!==data.model)||(policy.effort&&policy.effort!==data.effort)||
 (data.model==="default"&&(policy.model||policy.effort)))throw new Error("Native route was not resolved exactly.");
 return {model:data.model,effort:data.effort,complexity:data.complexity as "simple"|"standard"|"complex"};
}

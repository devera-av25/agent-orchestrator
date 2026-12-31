import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { apiClient } from "../lib/api-client";
import { daemonExecutionPolicy, effectiveExecutionPolicy, readExecutionPolicy, readWorkforceExecutionPolicy, mergeExecutionPolicies, providerConfigModels, type ExecutionPolicy, type ExecutionPolicyOverride } from "../lib/execution-routing";
import { teamHarnessForProvider, type TeamProvider } from "../lib/workforce-routing";
import { Button } from "./ui/button";

/** Small editor mounted only in Advanced or the workforce identity editor. */
export function TeamExecutionPolicy({ project, member, hint = "codex", override, onOverride, onChange, disabled, workforce = false, sessionId }: {
	project: string; member: string; hint?: TeamProvider; override?: ExecutionPolicyOverride;
	onOverride?: (policy?: ExecutionPolicyOverride) => void; onChange?: () => void; disabled?: boolean; workforce?: boolean; sessionId?: string;
}) {
	const {t} = useTranslation();
	const [scope,setScope] = useState(project ? "project" : "global");
	const [revision,setRevision] = useState(0);
	const [error,setError] = useState("");
 const queryClient=useQueryClient();
 const [saving,setSaving] = useState(false);
 const persisted = useQuery({
  queryKey:["team-execution-policy",project,member],retry:false,
  queryFn:()=>daemonExecutionPolicy(project,member),
 });
 const unavailable = persisted.isError || !persisted.data;
 const busy = disabled || saving || unavailable || persisted.isFetching;
	let policy: ExecutionPolicyOverride = {};
	let inherited: ExecutionPolicy = {};
	let invalid = false;
	try {
		const layers=persisted.data?.layers;
		if (workforce) policy = layers?.workforce ?? readWorkforceExecutionPolicy();
		else if (scope==="message") {
			policy = override ?? {};
			inherited = layers ? mergeExecutionPolicies(layers.workforce,layers.member,layers.project) : effectiveExecutionPolicy(project, member);
		} else if (scope==="global") {
			policy = layers?.member ?? readExecutionPolicy("",member);
			inherited = mergeExecutionPolicies(layers?.workforce ?? readWorkforceExecutionPolicy());
		} else {
			policy = layers?.project ?? readExecutionPolicy(project,member);
			inherited = layers ? mergeExecutionPolicies(layers.workforce,layers.member) : effectiveExecutionPolicy("",member);
		}
	} catch { invalid=true; }
	const effective = mergeExecutionPolicies(inherited,policy);
	const provider = effective.provider ?? effective.model?.provider ?? hint;
	const [browse,setBrowse] = useState<TeamProvider>(provider);
	const catalogProvider = effective.provider ?? browse;
	const inherit = "__inherit";
	const dynamic = "__dynamic";
	const selection = (value: string | null | undefined) => value===undefined&&!workforce?inherit:value??dynamic;
	const inheritLabel = (value?: string) => t("team.executionInherit") + " · " + (value ? t("team.executionLocked") + " " + value : t("team.executionDynamic"));
	const modeOptions = (value?: string) => <>
		{!workforce?<option value={inherit}>{inheritLabel(value)}</option>:null}
		<option value={dynamic}>{t("team.executionDynamic")}</option>
	</>;
	const catalog = useQuery({
		queryKey:["team-execution-catalog",catalogProvider,revision,sessionId], retry:false,
		queryFn:async()=>{
			if(sessionId && catalogProvider===hint && hint==="codex") {
				const {data,error}=await apiClient.GET("/api/v1/sessions/{sessionId}/conversation/models",{params:{path:{sessionId}}});
				if(error||!data?.models) throw new Error(t("team.routeUnavailable"));
				return data.models.filter(m=>m.id!=="default").map(m=>({id:m.id,label:m.displayName,efforts:m.efforts}));
			}
			if(sessionId && catalogProvider===hint && hint!=="codex") {
				const {data,error}=await apiClient.GET("/api/v1/sessions/{sessionId}/conversation/config-options",{params:{path:{sessionId}}});
				if(error||!data?.options) throw new Error(t("team.routeUnavailable"));
				return providerConfigModels(data.options).filter(m=>m.id!=="default").map(m=>({id:m.id,label:m.displayName,efforts:m.efforts}));
			}
			const {data,error} = await apiClient.GET("/api/v1/agents/{agent}/models",{params:{path:{agent:teamHarnessForProvider(catalogProvider)},query:{catalogOnly:true}}});
			if(error||!data)throw new Error(t("team.routeUnavailable"));
			return data.models.filter(m=>!m.unavailableReason&&m.id!=="default");
		},
	});
	const models = catalog.data ?? [];
	const efforts = [...new Set(models.filter(m=>!effective.model || (effective.model.provider===catalogProvider && m.id===effective.model.id)).flatMap(m=>m.efforts??[]))];
	const set = async (next: ExecutionPolicyOverride) => {
  if(busy)return;
  setSaving(true);
  try {
   if(scope==="message"&&!workforce)onOverride?.(next);
   else {
    // Use the revision from the displayed policy; the server guards concurrent
    // saves. Refresh the inherited layers before presenting the result.
    const result=await daemonExecutionPolicy(project,member,{},{
     scope:workforce?"workforce":scope==="global"?"member":"project",policy:next,revision:persisted.data!.revision,
    });
    queryClient.setQueryData(["team-execution-policy",project,member],result);
    void queryClient.invalidateQueries({queryKey:["team-execution-policy"]});
   }
   setRevision(v=>v+1);setError("");onChange?.();
  } catch {setError(t("team.executionSaveFailed"));void persisted.refetch();}
  finally{setSaving(false);}
 };
	return <div className="space-y-2 text-sm">
		<p className="font-medium">{t(workforce?"team.executionDefaults":"team.executionPolicy")}</p>
		{workforce?<p className="text-xs text-muted-foreground">{t("team.executionDefaultsHelp")}</p>:null}
		{project ? <label className="flex flex-col gap-1">{t("team.executionScope")}
			<select className="rounded-md border bg-background p-2" value={scope} disabled={busy} onChange={e=>setScope(e.target.value)}>
				<option value="project">{t("team.executionProject")}</option><option value="global">{t("team.executionGlobal")}</option>{onOverride?<option value="message">{t("team.executionMessage")}</option>:null}
			</select></label>:null}
		{invalid || persisted.isError ? <p role="alert">{t("team.executionSaveFailed")}</p>:null}
		<label className="flex flex-col gap-1">{t("team.providerChoice")}
			<select className="rounded-md border bg-background p-2" disabled={busy||invalid} value={selection(policy.provider)} onChange={e=>{const p=e.target.value;if(p!==inherit&&p!==dynamic)setBrowse(p as TeamProvider);set({...policy,provider:p===inherit?undefined:p===dynamic?null:p as TeamProvider});}}>
				{modeOptions(inherited.provider)}{(["codex","claude","agy"] as const).map(p=><option key={p} value={p}>{t("team.executionLocked")} · {p}</option>)}
			</select></label>
		{!effective.provider?<label className="flex flex-col gap-1">{t("team.executionBrowse")}
			<select className="rounded-md border bg-background p-2" disabled={disabled} value={browse} onChange={e=>setBrowse(e.target.value as TeamProvider)}>
				{(["codex","claude","agy"] as const).map(p=><option key={p} value={p}>{p}</option>)}
			</select></label>:null}
		<label className="flex flex-col gap-1">{t("team.routeModel")}
			<select className="rounded-md border bg-background p-2" disabled={busy||invalid} value={policy.model?policy.model.provider===catalogProvider?policy.model.id:"__other":selection(policy.model)} onChange={e=>set({...policy,model:e.target.value===inherit?undefined:e.target.value===dynamic?null:{provider:catalogProvider,id:e.target.value}})}>
				{modeOptions(inherited.model?inherited.model.provider+"/"+inherited.model.id:undefined)}
				{policy.model && (policy.model.provider!==catalogProvider || !models.some(m=>m.id===policy.model?.id))?<option value={policy.model.provider===catalogProvider?policy.model.id:"__other"} disabled>{t("team.executionLocked")} · {policy.model.provider}/{policy.model.id}</option>:null}
				{models.map(m=><option key={m.id} value={m.id}>{t("team.executionLocked")} · {m.label||m.id}</option>)}
			</select></label>
		<label className="flex flex-col gap-1">{t("team.routeEffort")}
			<select aria-label={t("team.routeEffort")} className="rounded-md border bg-background p-2" disabled={busy||invalid} value={selection(policy.effort)} onChange={e=>set({...policy,effort:e.target.value===inherit?undefined:e.target.value===dynamic?null:e.target.value})}>
				{modeOptions(inherited.effort)}
				{policy.effort&&!efforts.includes(policy.effort)?<option value={policy.effort} disabled>{t("team.executionLocked")} · {policy.effort}</option>:null}
				{efforts.map(e=><option key={e} value={e}>{t("team.executionLocked")} · {e}</option>)}
			</select></label>
		{effective.provider&&effective.model&&effective.provider!==effective.model.provider?<p role="alert">{t("team.executionConflict")}</p>:null}
		{catalog.isError?<p role="status">{t("team.routeUnavailable")}</p>:null}
		{error?<p role="alert">{error}</p>:null}
		<div className="flex flex-wrap gap-2">
			<Button size="sm" variant="quiet" disabled={disabled||saving} onClick={()=>{void persisted.refetch();void catalog.refetch();}}>{t("team.chatRefresh")}</Button>
			<Button size="sm" variant="quiet" disabled={busy} onClick={()=>void set({})}>{t(workforce?"team.executionResetDefaults":"team.executionReset")}</Button>
		</div>
		<p className="text-xs text-muted-foreground">{t("team.executionHelp")}</p>
	</div>;
}

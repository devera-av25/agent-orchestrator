import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { apiClient } from "../lib/api-client";
import { clearExecutionPolicy, effectiveExecutionPolicy, readExecutionPolicy, saveExecutionPolicy, type ExecutionPolicy } from "../lib/execution-routing";
import { teamHarnessForProvider, type TeamProvider } from "../lib/workforce-routing";
import { Button } from "./ui/button";

/** Small editor mounted only in Advanced or the workforce identity editor. */
export function TeamExecutionPolicy({ project, member, hint = "codex", override, onOverride, onChange, disabled }: {
	project: string; member: string; hint?: TeamProvider; override?: ExecutionPolicy;
	onOverride?: (policy?: ExecutionPolicy) => void; onChange?: () => void; disabled?: boolean;
}) {
	const {t} = useTranslation();
	const [scope,setScope] = useState(project ? "project" : "global");
	const [revision,setRevision] = useState(0);
	const [error,setError] = useState("");
	let policy: ExecutionPolicy = {};
	let invalid = false;
	try { policy = scope==="message" ? override ?? effectiveExecutionPolicy(project,member) : scope==="global" ? readExecutionPolicy("",member) : effectiveExecutionPolicy(project,member); }
	catch { invalid=true; }
	const provider = policy.provider ?? policy.model?.provider ?? hint;
	const [browse,setBrowse] = useState<TeamProvider>(provider);
	const catalogProvider = policy.provider ?? browse;
	const catalog = useQuery({
		queryKey:["team-execution-catalog",catalogProvider,revision], retry:false,
		queryFn:async()=>{
			const {data,error} = await apiClient.GET("/api/v1/agents/{agent}/models",{params:{path:{agent:teamHarnessForProvider(catalogProvider)},query:{catalogOnly:true}}});
			if(error||!data)throw new Error(t("team.routeUnavailable"));
			return data.models.filter(m=>!m.unavailableReason&&m.id!=="default");
		},
	});
	const models = catalog.data ?? [];
	const efforts = [...new Set(models.filter(m=>!policy.model || m.id===policy.model.id).flatMap(m=>m.efforts??[]))];
	const set = (next: ExecutionPolicy) => {
		try {
			if(scope==="message") onOverride?.(next);
			else saveExecutionPolicy(scope==="global"?"":project,member,next);
			setRevision(v=>v+1);setError("");onChange?.();
		} catch {setError(t("team.executionSaveFailed"));}
	};
	return <div className="space-y-2 text-sm">
		<p className="font-medium">{t("team.executionPolicy")}</p>
		{project ? <label className="flex flex-col gap-1">{t("team.executionScope")}
			<select className="rounded-md border bg-background p-2" value={scope} disabled={disabled} onChange={e=>setScope(e.target.value)}>
				<option value="project">{t("team.executionProject")}</option><option value="global">{t("team.executionGlobal")}</option>{onOverride?<option value="message">{t("team.executionMessage")}</option>:null}
			</select></label>:null}
		{invalid ? <p role="alert">{t("team.executionSaveFailed")}</p>:null}
		<label className="flex flex-col gap-1">{t("team.providerChoice")}
			<select className="rounded-md border bg-background p-2" disabled={disabled||invalid} value={policy.provider??""} onChange={e=>{const p=e.target.value as TeamProvider|"";if(p)setBrowse(p);set({...policy,provider:p||undefined});}}>
				<option value="">{t("team.executionDynamic")}</option>{(["codex","claude","agy"] as const).map(p=><option key={p} value={p}>{t("team.executionLocked")} · {p}</option>)}
			</select></label>
		{!policy.provider?<label className="flex flex-col gap-1">{t("team.executionBrowse")}
			<select className="rounded-md border bg-background p-2" disabled={disabled} value={browse} onChange={e=>setBrowse(e.target.value as TeamProvider)}>
				{(["codex","claude","agy"] as const).map(p=><option key={p} value={p}>{p}</option>)}
			</select></label>:null}
		<label className="flex flex-col gap-1">{t("team.routeModel")}
			<select className="rounded-md border bg-background p-2" disabled={disabled||invalid} value={policy.model?.provider===catalogProvider?policy.model.id:policy.model?"__other":""} onChange={e=>set({...policy,model:e.target.value?{provider:catalogProvider,id:e.target.value}:undefined})}>
				<option value="">{t("team.executionDynamic")}</option>
				{policy.model && (policy.model.provider!==catalogProvider || !models.some(m=>m.id===policy.model?.id))?<option value={policy.model.provider===catalogProvider?policy.model.id:"__other"} disabled>{t("team.executionLocked")} · {policy.model.provider}/{policy.model.id}</option>:null}
				{models.map(m=><option key={m.id} value={m.id}>{t("team.executionLocked")} · {m.label||m.id}</option>)}
			</select></label>
		<label className="flex flex-col gap-1">{t("team.routeEffort")}
			<select className="rounded-md border bg-background p-2" disabled={disabled||invalid} value={policy.effort??""} onChange={e=>set({...policy,effort:e.target.value||undefined})}>
				<option value="">{t("team.executionDynamic")}</option>
				{policy.effort&&!efforts.includes(policy.effort)?<option value={policy.effort} disabled>{t("team.executionLocked")} · {policy.effort}</option>:null}
				{efforts.map(e=><option key={e} value={e}>{t("team.executionLocked")} · {e}</option>)}
			</select></label>
		{catalog.isError?<p role="status">{t("team.routeUnavailable")}</p>:null}
		{error?<p role="alert">{error}</p>:null}
		<div className="flex flex-wrap gap-2">
			<Button size="sm" variant="quiet" disabled={disabled} onClick={()=>void catalog.refetch()}>{t("team.chatRefresh")}</Button>
			<Button size="sm" variant="quiet" disabled={disabled} onClick={()=>{try{if(scope==="message")onOverride?.(undefined);else clearExecutionPolicy(scope==="global"?"":project,member);setRevision(v=>v+1);setError("");onChange?.();}catch{setError(t("team.executionSaveFailed"));}}}>{t("team.executionReset")}</Button>
		</div>
		<p className="text-xs text-muted-foreground">{t("team.executionHelp")}</p>
	</div>;
}

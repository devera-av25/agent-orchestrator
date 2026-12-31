import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { components } from "../../api/schema";
import { apiClient, apiErrorMessage } from "../lib/api-client";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

export type APIProvider = components["schemas"]["ApiprovidersProvider"];
export const apiProviderKey = ["local-api-providers"] as const;
export function useAPIProviders(enabled = true) {
	return useQuery({queryKey: apiProviderKey, enabled, retry: false, queryFn: async () => {
		const {data,error} = await apiClient.GET("/api/v1/settings/api-providers");
		if(error || !data) throw new Error(apiErrorMessage(error,"API providers unavailable"));
		return data;
	}});
}
const blank = (): APIProvider => ({id:crypto.randomUUID(), name:"DeepSeek", baseUrl:"https://api.deepseek.com", protocol:"openai-chat", enabled:true, models:[], dailyBudgetMicros:0,inputMicrosPerMillion:0,outputMicrosPerMillion:0,maxOutputTokens:0});
export function APIProviderSettings() {
	const {t}=useTranslation();
	const registry=useAPIProviders();
	const query=useQueryClient();
	const [draft,setDraft]=useState<APIProvider>();
	const [key,setKey]=useState("");
	const [busy,setBusy]=useState(false);
	const [notice,setNotice]=useState("");
	const update=(patch:Partial<APIProvider>)=>setDraft(old=>old?{...old,...patch}:old);
	const edit=(p:APIProvider)=>{setDraft({...p,enabled:true});setKey("");setNotice("");};
	const save=async()=>{
		if(!draft||busy||!key.trim())return;
		setBusy(true);setNotice("");
		try{
			const {data,error}=await apiClient.PUT("/api/v1/settings/api-providers",{body:{provider:draft,apiKey:key}});
			if(error||!data)throw new Error(t("team.apiSaveFailed"));
			query.setQueryData(apiProviderKey,data);setDraft(undefined);
		}catch{setNotice(t("team.apiSaveFailed"));}
		finally{setBusy(false);setKey("");}
	};
	const disable=async(id:string)=>{
		setBusy(true);setNotice("");
		try{const {data,error}=await apiClient.POST("/api/v1/settings/api-providers/disable",{body:{id}});
			if(error||!data)throw new Error();query.setQueryData(apiProviderKey,data);setDraft(undefined);setKey("");
		}catch{setNotice(t("team.apiSaveFailed"));}finally{setBusy(false);}
	};
	return <details className="border-b pb-3">
		<summary className="cursor-pointer text-sm font-medium">{t("team.apiProviders")}</summary>
		<div className="space-y-3 pt-3">
			<p className="text-sm text-muted-foreground">{t("team.apiSettingsHelp")}</p>
			{registry.isError?<p role="alert">{t("team.apiSaveFailed")}</p>:null}
			{registry.data?.providers.map(p=><div key={p.id} className="flex flex-wrap items-center gap-2 text-sm">
				<span className="min-w-0 flex-1 break-all">{p.name} · {p.enabled?t("team.apiEnabled"):t("team.apiDisabled")} · {p.models.map(m=>m.id).join(", ")}</span>
				<Button size="sm" variant="quiet" disabled={busy} onClick={()=>edit(p)}>{t("team.apiEdit")}</Button>
				{p.enabled?<Button size="sm" variant="quiet" disabled={busy} onClick={()=>void disable(p.id)}>{t("team.apiDisable")}</Button>:null}
			</div>)}
			<Button size="sm" variant="secondary" disabled={busy||!registry.data} onClick={()=>edit(blank())}>{t("team.apiAdd")}</Button>
			{draft?<div className="space-y-2">
				<label className="block text-sm">{t("team.name")}<Input value={draft.name} maxLength={80} disabled={busy} onChange={e=>update({name:e.target.value})}/></label>
				<label className="block text-sm">{t("team.apiBaseUrl")}<Input value={draft.baseUrl} disabled={busy} onChange={e=>update({baseUrl:e.target.value})}/></label>
				<label className="block text-sm">{t("team.apiProtocol")}<select className="w-full rounded-md border bg-background p-2" value={draft.protocol} disabled={busy} onChange={e=>update({protocol:e.target.value})}><option value="openai-chat">OpenAI Chat Completions</option><option value="anthropic-messages">Anthropic Messages</option></select></label>
				<label className="block text-sm">{t("team.apiKey")}<Input type="password" autoComplete="off" value={key} disabled={busy} onChange={e=>setKey(e.target.value)}/></label>
				<details className="rounded-md border p-2">
					<summary className="cursor-pointer text-sm">{t("team.apiOptionalControls")}{(draft.dailyBudgetMicros||draft.inputMicrosPerMillion||draft.outputMicrosPerMillion||draft.maxOutputTokens)>0 ? " · "+t("team.apiOverridesConfigured") : ""}</summary>
					<div className="space-y-2 pt-2">
					<p className="text-xs text-muted-foreground">{t("team.apiOptionalHelp")}</p>
				{(["dailyBudgetMicros","inputMicrosPerMillion","outputMicrosPerMillion"] as const).map(field=><label key={field} className="block text-sm">{t(field==="dailyBudgetMicros"?"team.apiBudget":field==="inputMicrosPerMillion"?"team.apiInputRate":"team.apiOutputRate")}<Input type="number" min="0" step="any" placeholder={t(field==="dailyBudgetMicros"?"team.apiNoBudget":"team.apiUnknownCost")} value={draft[field]/1000000||""} disabled={busy} onChange={e=>update({[field]:Math.round(Number(e.target.value)*1000000)})}/></label>)}
				<label className="block text-sm">{t("team.apiOutputLimit")}<Input type="number" min="0" max="10000000" step="1" placeholder={t("team.apiProviderDefault")} value={draft.maxOutputTokens||""} disabled={busy} onChange={e=>update({maxOutputTokens:Number(e.target.value)})}/></label>
					<Button size="sm" variant="quiet" disabled={busy} onClick={()=>update({dailyBudgetMicros:0,inputMicrosPerMillion:0,outputMicrosPerMillion:0,maxOutputTokens:0})}>{t("team.apiResetOverrides")}</Button>
					</div>
				</details>
				<div className="flex gap-2"><Button disabled={busy||!key.trim()||!draft.name.trim()||!draft.baseUrl.startsWith("https://")} onClick={()=>void save()}>{t("team.apiDiscover")}</Button><Button variant="quiet" disabled={busy} onClick={()=>{setDraft(undefined);setKey("");}}>{t("team.collaborationClose")}</Button></div>
			</div>:null}
			{notice?<p role="alert">{notice}</p>:null}
		</div>
	</details>;
}

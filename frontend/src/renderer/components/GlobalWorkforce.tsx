import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { apiClient, apiErrorMessage } from "../lib/api-client";
import type { WorkforceMember } from "../lib/workforce-routing";
import { APIProviderSettings } from "./APIProviderSettings";
import { TeamExecutionPolicy } from "./TeamExecutionPolicy";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";

export const workforceKey = ["local-workforce"] as const;
export function useWorkforce(enabled = true) {
	return useQuery({ queryKey: workforceKey, enabled, retry: false, queryFn: async () => {
		const { data, error } = await apiClient.GET("/api/v1/settings/workforce");
		if (error || !data) throw new Error(apiErrorMessage(error, "Workforce unavailable"));
		return data;
	}});
}
export function GlobalWorkforce() {
	const { t } = useTranslation();
	const registry = useWorkforce();
	const client = useQueryClient();
	const [draft, setDraft] = useState<WorkforceMember>();
	const [revision, setRevision] = useState("");
	const [pending, setPending] = useState(false);
	const [notice, setNotice] = useState("");
	const [, refreshPolicies] = useState(0);
	const members = registry.data?.members ?? [];
	const select = (m: WorkforceMember) => { setDraft({ ...m }); setRevision(registry.data?.revision ?? ""); setNotice(""); };
	const save = async (member: WorkforceMember) => {
		if (!registry.data || pending) return;
		setPending(true); setNotice("");
		try {
			const {data,error} = await apiClient.PUT("/api/v1/settings/workforce", {body: {revision, members: members.some(m=>m.id===member.id) ? members.map(m=>m.id===member.id?member:m) : [...members,member]}});
			if (error || !data) throw new Error(apiErrorMessage(error,t("team.saveFailed")));
			client.setQueryData(workforceKey,data); setDraft(undefined);
		} catch (error) { setNotice(apiErrorMessage(error,t("team.saveFailed"))); }
		finally { setPending(false); }
	};
	return <section className="flex flex-col gap-3">
		<p className="text-sm text-muted-foreground">{t("team.workforceHelp")}</p>
		<div className="border-b pb-3"><TeamExecutionPolicy workforce project="" member="" onChange={()=>refreshPolicies(v=>v+1)}/></div>
		<APIProviderSettings/>
		{registry.isError ? <p role="alert">{t("team.workforceUnavailable")}</p> : null}
		<div className="flex flex-wrap gap-1">{members.map(m=><Button key={m.id} type="button" size="sm" variant={draft?.id===m.id?"secondary":"quiet"} disabled={pending} onClick={()=>select(m)}>{m.name}{m.archived?" · "+t("team.archived"):""}</Button>)}
		<Button size="sm" variant="secondary" disabled={pending || !registry.data || members.length>=32} onClick={()=>select({id:crypto.randomUUID(),name:"",role:""})}>{t("team.add")}</Button></div>
		{draft ? <div className="flex flex-col gap-2">
			<label className="text-sm">{t("team.name")}<Input maxLength={64} value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
			<label className="text-sm">{t("team.role")}<Input maxLength={128} value={draft.role} onChange={e=>setDraft({...draft,role:e.target.value})}/></label>
			<label className="text-sm">{t("settings.project.instructions")}<Textarea maxLength={4000} value={draft.instructions??""} onChange={e=>setDraft({...draft,instructions:e.target.value})}/></label>
			{members.some(m=>m.id===draft.id)?<TeamExecutionPolicy key={draft.id} project="" member={draft.id} disabled={pending}/>:null}
			<div className="flex gap-2"><Button disabled={pending||!draft.name.trim()||!draft.role.trim()} onClick={()=>void save({...draft,name:draft.name.trim(),role:draft.role.trim()})}>{t("team.save")}</Button>
			{members.some(m=>m.id===draft.id) ? <Button variant="secondary" disabled={pending} onClick={()=>void save({...draft,archived:!draft.archived})}>{t(draft.archived?"team.restore":"team.archive")}</Button>:null}</div>
		</div>:null}
		{notice ? <p role="alert">{notice}</p>:null}
	</section>;
}

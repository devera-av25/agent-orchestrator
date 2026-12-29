import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ProjectSettingsSection } from "@aoagents/product-ui";
import type { components } from "../../api/schema";
import { apiClient, apiErrorMessage } from "../lib/api-client";
import { Button } from "./ui/button";
import { recommendWorkflowTeam } from "../lib/workforce-routing";
import { useWorkforce } from "./GlobalWorkforce";
import { defaultWorkflowAccount, initializeWorkflow, workflowAccounts, workflowSessionEligible, type WorkflowParticipant } from "../lib/team-workflow-initialization";
import { Textarea } from "./ui/textarea";

type Project = components["schemas"]["Project"];
type Session = components["schemas"]["ControllersSessionView"];
type Request = components["schemas"]["ChatTeamWorkflowRequest"];
type Run = components["schemas"]["ChatTeamWorkflow"];

export function ProjectTeamWorkflow({ project, sessions, initialGoal = "" }: { project: Project; sessions: Session[]; initialGoal?: string }) {
	const { t } = useTranslation();
	const client = useQueryClient();
	const workforce = useWorkforce();
	const [goal, setGoal] = useState(initialGoal);
	const [implement, setImplement] = useState(false);
	const [parallel, setParallel] = useState(Boolean(initialGoal));
	const [overrides, setOverrides] = useState<(string | undefined)[]>([undefined,undefined,undefined]);
	const [accountOverrides, setAccountOverrides] = useState<string[]>(["","",""]);
	const roster = project.config?.teamMembers ?? [];
	const identities = [...roster.filter(m=>!m.archived), ...(workforce.data?.members ?? []).filter(m=>!m.archived && !roster.some(r=>r.id===m.id || r.name.toLowerCase()===m.name.toLowerCase()))];
	const active = sessions.filter(s=>workflowSessionEligible(s,project.id,true) && identities.some(m=>m.id===s.teamMemberId));
	const recommended = recommendWorkflowTeam(goal,identities.map(member=>({member,sessionId:active.find(s=>s.teamMemberId===member.id && s.harness==="codex")?.id})));
	const values = recommended.map((value,i)=>overrides[i] ?? value);
	const [architect] = values;
	const accounts = useQuery({
		queryKey:["team-workforce-accounts"],retry:false,
		queryFn:async()=>{const {data,error}=await apiClient.GET("/api/v1/agents/accounts",{params:{query:{cached:true}}});if(error||!data)throw new Error(t("team.subscriptionRequired"));return data.accounts;},
	});
	const participants = values.map((value,i)=>{
		const session = active.find(s=>s.id===value && (s.harness==="codex" || (i===1&&implement&&!parallel)));
		const member = identities.find(m=>m.id===(session?.teamMemberId ?? (value.startsWith("member:")?value.slice(7):"")));
		const eligible = workflowAccounts(accounts.data??[],i===1&&implement&&!parallel);
		const accountId = session ? undefined : accountOverrides[i] || defaultWorkflowAccount(eligible)?.id;
		return member && (session || eligible.some(a=>a.id===accountId)) ? {member,session,accountId} : undefined;
	});
	const [pending, setPending] = useState(false);
	const [notice, setNotice] = useState("");
	const [probeResult, setProbeResult] = useState<components["schemas"]["PortsTeamKnowledgeProbe"] | undefined>(undefined);
	const request = useRef<Request | undefined>(undefined);
	const initialization = useRef<{id:string;launchIds:string[];participants:WorkflowParticipant[]} | undefined>(undefined);
	const starting = useRef(false);
	const status = useQuery({
		queryKey: ["team-workflow", project.id],
		queryFn: async () => {
			const { data, error } = await apiClient.GET("/api/v1/projects/{id}/team-workflow", { params: { path: { id: project.id } } });
			if (error || !data) throw new Error(t("team.workflowLoadFailed"));
			return data;
		},
		refetchInterval: 2000,
	});
	const members = new Map(identities.map(member=>[member.id,member.name]));
	const running = status.data?.state === "running";
	const blocked = pending || running || status.isLoading || status.isError;
	const chosen = participants.map(p=>p?.member.id);
	const allowed = !blocked && !accounts.isError && chosen.every(Boolean) && new Set(chosen).size === 3 && goal.trim().length > 0;
	const change = () => { request.current = undefined; initialization.current=undefined; setNotice(""); setProbeResult(undefined); };
	const select = (i:number,value:string) => {setOverrides(old=>old.map((v,j)=>j===i?value:v));setAccountOverrides(old=>old.map((v,j)=>j===i?"":v));change();};
	const probe = async () => {
		if (!active.some(s=>s.id===architect) || blocked) return;
		setPending(true); setNotice(""); setProbeResult(undefined);
		try {
			const { data, error } = await apiClient.POST("/api/v1/sessions/{sessionId}/team-knowledge/probe", { params: { path: { sessionId: architect } } });
			if (error || !data) throw new Error(apiErrorMessage(error, t("team.probeFailed")));
			setProbeResult(data);
		} catch (err) { setNotice(apiErrorMessage(err, t("team.probeFailed"))); }
		finally { setPending(false); }
	};
	const start = async () => {
		if (!allowed || starting.current) return;
		starting.current=true;
		setPending(true);
		setNotice("");
		try {
			if (!request.current) {
				if (!initialization.current) {
					setOverrides([...values]);
					setAccountOverrides(participants.map(p=>p?.accountId??""));
				}
				initialization.current ??= {id:crypto.randomUUID(),launchIds:Array.from({length:3},()=>crypto.randomUUID()),participants:participants.filter((p):p is NonNullable<typeof p>=>Boolean(p))};
				const init = initialization.current;
				const bound = await initializeWorkflow(project.id,init.participants,init.id,implement&&!parallel,p=>client.setQueryData(["project",p.id],p),init.launchIds);
				request.current = {...bound,goal:goal.trim(),implement,...(parallel?{parallel:true}:{})};
			}
			const { data, error } = await apiClient.POST("/api/v1/projects/{id}/team-workflow", { params: { path: { id: project.id } }, body:request.current });
			if (error || !data) throw new Error(apiErrorMessage(error,t("team.workflowStartFailed")));
			setOverrides([undefined,undefined,undefined]);
			setAccountOverrides(["","",""]);
			request.current = undefined;
			initialization.current = undefined;
			await status.refetch();
		} catch (error) { setNotice(error instanceof Error ? error.message : t("team.workflowStartFailed")); }
		finally {
			starting.current=false;
			void client.invalidateQueries({queryKey:["team-chat-sessions",project.id]});
			setPending(false);
		}
	};
	const cancel = async () => {
		if (!status.data?.id || pending) return;
		setPending(true);
		try {
			const { error } = await apiClient.POST("/api/v1/projects/{id}/team-workflow/cancel", { params: { path: { id: project.id } }, body: { id: status.data.id } });
			if (error) throw new Error(t("team.workflowCancelFailed"));
			await status.refetch();
		} catch { setNotice(t("team.workflowCancelFailed")); }
		finally { setPending(false); }
	};
	const picker = (label:string,i:number,allowMixed=false) => {
		const value=values[i];
		const eligible=workflowAccounts(accounts.data??[],allowMixed);
		return <div className="space-y-1">
			<label className="flex flex-col gap-1 text-sm">{label}
				<select className="rounded-md border bg-background p-2" value={value} disabled={blocked} onChange={event=>select(i,event.target.value)}>
					<option value="">{t("team.chooseAgent")}</option>
					{active.filter(s=>s.harness==="codex"||allowMixed).map(s=><option key={s.id} value={s.id}>{members.get(s.teamMemberId??"")} · {s.id} · {s.harness} · {s.displayStatus}</option>)}
					{identities.map(m=><option key={m.id} value={"member:"+m.id}>{m.name} · {t("team.workflowNewChat")}</option>)}
				</select>
			</label>
			{value.startsWith("member:") ? <label className="flex flex-col gap-1 text-sm">{t("team.workflowAccount")}
				<select className="rounded-md border bg-background p-2" value={accountOverrides[i]} disabled={blocked} onChange={event=>{setAccountOverrides(old=>old.map((v,j)=>j===i?event.target.value:v));change();}}>
					<option value="">{t("team.autoSubscription")} · {defaultWorkflowAccount(eligible)?.provider??t("team.usageUnknown")}</option>
					{eligible.map(a=><option key={a.id} value={a.id}>{a.provider} · {a.name||a.id}</option>)}
				</select>
				{!eligible.length&&!accounts.isPending?<span role="status">{t("team.subscriptionRequired")}</span>:null}
			</label>:null}
		</div>;
	};
	const current: Run | undefined = status.data?.state !== "idle" ? status.data : undefined;
	return <ProjectSettingsSection title={t("team.workflowTitle")}>
		<p className="text-sm text-muted-foreground">{t("team.workflowDescription")}</p>
		<Button type="button" size="sm" variant="secondary" disabled={blocked} onClick={()=>{setOverrides([undefined,undefined,undefined]);setAccountOverrides(["","",""]);change();}}>{t("team.workflowRecommend")}</Button>
  {picker(t("team.workflowArchitect"),0)}
		<Button type="button" variant="secondary" disabled={blocked || !active.some(s=>s.id===architect)} onClick={() => void probe()}>{t("team.probe")}</Button>
		{probeResult ? <div role="status" className="space-y-1 rounded-md border p-3 text-sm"><p>{probeResult.detail}</p><p>{t("team.probeStatus", { inventory: t(probeResult.inventoryKnown ? (probeResult.advertised ? "team.probeAdvertised" : "team.probeMissing") : "team.probeUnknown"), result: t(probeResult.callSucceeded ? "team.probePassed" : "team.probeCallFailed") })}</p>{probeResult.callSucceeded ? <p>{t("team.probeCounts", { nodes: probeResult.nodes, edges: probeResult.edges })}</p> : null}</div> : null}
		{picker(t("team.workflowDeveloper"),1,implement && !parallel)}
		{picker(t("team.workflowReviewer"),2)}
		<label className="text-sm">{t("team.workflowGoal")}<Textarea value={goal} maxLength={2000} disabled={blocked} onChange={(event) => { setGoal(event.target.value); change(); }} /></label>
		<label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={parallel} disabled={blocked} onChange={event=>{ setParallel(event.target.checked);setImplement(false);setOverrides(old=>old.map((v,i)=>i===1?undefined:v));setAccountOverrides(old=>old.map((v,i)=>i===1?"":v));change(); }} />{t("team.workflowParallel")}</label>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={implement} disabled={blocked || parallel} onChange={(event) => { setImplement(event.target.checked); if(!event.target.checked){setOverrides(old=>old.map((v,i)=>i===1?undefined:v));setAccountOverrides(old=>old.map((v,i)=>i===1?"":v));} change(); }} />{t("team.workflowImplement")}</label>
		<p className="text-sm text-muted-foreground">{t("team.workflowLimit")}</p><p className="text-xs text-muted-foreground">{t("team.workflowMixedBoundary")}</p>
		<div className="flex flex-wrap gap-2">
			<Button type="button" disabled={!allowed} onClick={() => void start()}>{t(initialization.current ? "team.workflowRetry" : "team.workflowStart")}</Button>
			{running ? <Button type="button" variant="secondary" disabled={pending} onClick={() => void cancel()}>{t("team.workflowStop")}</Button> : null}
		</div>
		{pending && starting.current ? <p role="status" className="text-sm text-muted-foreground">{t("team.workflowInitializing")}</p> : null}
		{current ? <div role="status" className="space-y-1 rounded-md border p-3 text-sm">
			<div className="font-medium">{t("team.workflowStatus", { state: current.state, stage: current.stage })}</div>
			<p className="text-muted-foreground">{current.detail}</p>
			<p className="text-muted-foreground">{t("team.workflowTurns", { count: current.turnIds.length })}</p>
   {[current.architect,current.developer,current.reviewer].map((id,i)=>{const session=active.find(s=>s.id===id);return <div key={id} className="flex flex-wrap justify-between gap-2"><span>{members.get(session?.teamMemberId??"")??id} · {session?.harness??t("team.usageUnknown")}</span><span>{current.state==="completed"?t("team.workflowDone"):current.turnIds[i]?session?.displayStatus??t("team.workflowDispatched"):t("team.workflowWaiting")}</span></div>;})}
		</div> : null}
		{notice || status.isError || workforce.isError || accounts.isError ? <p role="alert" className="text-sm text-destructive">{notice || t(accounts.isError ? "team.subscriptionRequired" : "team.workflowLoadFailed")}</p> : null}
	</ProjectSettingsSection>;
}

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ProjectSettingsSection } from "@aoagents/product-ui";
import type { components } from "../../api/schema";
import { apiClient, apiErrorMessage } from "../lib/api-client";
import { Button } from "./ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { useSettings } from "../hooks/useSettings";
import { chooseExecutionAccount, effectiveExecutionPolicy } from "../lib/execution-routing";
import { recommendCollaborationTeam, recommendWorkflowTeam } from "../lib/workforce-routing";
import { useWorkforce } from "./GlobalWorkforce";
import { defaultWorkflowAccount, initializeWorkflow, workflowAccounts, workflowSessionEligible, type WorkflowParticipant } from "../lib/team-workflow-initialization";
import { Textarea } from "./ui/textarea";

type Project = components["schemas"]["Project"];
type Session = components["schemas"]["ControllersSessionView"];
type Request = components["schemas"]["ChatTeamWorkflowRequest"];
type Run = components["schemas"]["ChatTeamWorkflow"];

export function ProjectTeamWorkflow({ project, sessions, initialGoal = "", inline = false, planning = true, onClose, onStarted, onPending }: { project: Project; sessions: Session[]; initialGoal?: string; inline?: boolean; planning?: boolean; onClose?: () => void; onStarted?: () => void; onPending?: (pending: boolean) => void }) {
	const { t } = useTranslation();
	const client = useQueryClient();
	const workforce = useWorkforce();
	const preferences = useSettings();
	const [goal, setGoal] = useState(initialGoal);
	const [implement, setImplement] = useState(false);
	const [parallel, setParallel] = useState(Boolean(initialGoal));
	const [overrides, setOverrides] = useState<string[] | undefined>();
	const [accountOverrides, setAccountOverrides] = useState<string[]>([]);
	const roster = project.config?.teamMembers ?? [];
	const identities = [...roster.filter(m=>!m.archived), ...(workforce.data?.members ?? []).filter(m=>!m.archived && !roster.some(r=>r.id===m.id || r.name.toLowerCase()===m.name.toLowerCase()))];
	const active = sessions.filter(s=>workflowSessionEligible(s,project.id,true) && identities.some(m=>m.id===s.teamMemberId));
	const candidates = identities.map(member=>({member,sessionId:active.find(s=>s.teamMemberId===member.id && s.harness==="codex")?.id}));
 const recommended = inline ? recommendCollaborationTeam(initialGoal,candidates,implement) : [...recommendWorkflowTeam(goal,candidates,implement)];
 const values = overrides ?? recommended;
 const task = inline ? initialGoal : goal;
	const [architect] = values;
	const accounts = useQuery({
		queryKey:["team-workforce-accounts"],retry:false,
		queryFn:async()=>{const {data,error}=await apiClient.GET("/api/v1/agents/accounts",{params:{query:{cached:true}}});if(error||!data)throw new Error(t("team.subscriptionRequired"));return data.accounts;},
	});
	const participants = values.map((value,i)=>{
		const session = active.find(s=>s.id===value && (s.harness==="codex" || (i===1&&implement&&!parallel)));
		const member = identities.find(m=>m.id===(session?.teamMemberId ?? (value.startsWith("member:")?value.slice(7):"")));
		const eligible = workflowAccounts(accounts.data??[],i===1&&implement&&!parallel);
		let accountId: string|undefined;
		try {accountId = session ? undefined : chooseExecutionAccount(eligible,member?effectiveExecutionPolicy(project.id,member.id):{},undefined,accountOverrides[i]||undefined)?.id;}
		catch {return undefined;}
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
 useEffect(()=>{
  if (!starting.current && request.current && status.data?.id===request.current.id) {
   initialization.current=undefined;
   request.current=undefined;
   setOverrides(undefined);
   setAccountOverrides([]);
   setNotice("");
   onStarted?.();
  }
 },[status.data,onStarted]);
	const blocked = pending || running || status.isLoading || status.isError;
 const editingBlocked = blocked || Boolean(initialization.current);
	const chosen = participants.map(p=>p?.member.id);
	const allowed = !blocked && !accounts.isError && chosen.every(Boolean) && new Set(chosen).size === chosen.length && chosen.length >= (implement ? 3 : 2) && chosen.length <= 6 && task.trim().length > 0 && new TextEncoder().encode(task.trim()).length <= 4000;
	const change = () => { request.current = undefined; initialization.current=undefined; setNotice(""); setProbeResult(undefined); };
	const select = (i:number,value:string) => {setOverrides(values.map((v,j)=>j===i?value:v));setAccountOverrides(values.map((_,j)=>j===i?"":accountOverrides[j]??""));change();};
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
  onPending?.(true);
		setNotice("");
		try {
			if (!request.current) {
				if (!initialization.current) {
					setOverrides([...values]);
					setAccountOverrides(participants.map(p=>p?.accountId??""));
				}
				initialization.current ??= {id:crypto.randomUUID(),launchIds:Array.from({length:values.length},()=>crypto.randomUUID()),participants:participants.filter((p):p is NonNullable<typeof p>=>Boolean(p))};
				const init = initialization.current;
				if (!preferences.settings || preferences.error) throw new Error(t("team.routeUnavailable"));
				const bound = await initializeWorkflow(project.id,init.participants,init.id,implement&&!parallel,p=>client.setQueryData(["project",p.id],p),init.launchIds,task.trim(),Object.fromEntries(Object.entries(preferences.settings?.harnessDefaults??{}).map(([h,v])=>[h,v.disabledModels??[]])));
				request.current = {...bound,goal:task.trim(),implement,...(parallel?{parallel:true}:{})};
			}
			const { data, error } = await apiClient.POST("/api/v1/projects/{id}/team-workflow", { params: { path: { id: project.id } }, body:request.current });
			if (error || !data) throw new Error(apiErrorMessage(error,t("team.workflowStartFailed")));
			setOverrides(undefined);
			setAccountOverrides([]);
			request.current = undefined;
			initialization.current = undefined;
			await status.refetch();
   onStarted?.();
		} catch (error) { setNotice(error instanceof Error ? error.message : t("team.workflowStartFailed")); }
		finally {
			starting.current=false;
   onPending?.(false);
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
				<select className="rounded-md border bg-background p-2" value={value} disabled={editingBlocked} onChange={event=>select(i,event.target.value)}>
					<option value="">{t("team.chooseAgent")}</option>
					{active.filter(s=>s.harness==="codex"||allowMixed).map(s=><option key={s.id} value={s.id}>{members.get(s.teamMemberId??"")} · {s.id} · {s.harness} · {s.displayStatus}</option>)}
					{identities.map(m=><option key={m.id} value={"member:"+m.id}>{m.name} · {t("team.workflowNewChat")}</option>)}
				</select>
			</label>
			{value.startsWith("member:") ? <label className="flex flex-col gap-1 text-sm">{t("team.workflowAccount")}
				<select className="rounded-md border bg-background p-2" value={accountOverrides[i]??""} disabled={editingBlocked} onChange={event=>{setAccountOverrides(values.map((_,j)=>j===i?event.target.value:accountOverrides[j]??""));change();}}>
					<option value="">{t("team.autoSubscription")} · {defaultWorkflowAccount(eligible)?.provider??t("team.usageUnknown")}</option>
					{eligible.map(a=><option key={a.id} value={a.id}>{a.provider} · {a.name||a.id}</option>)}
				</select>
				{!eligible.length&&!accounts.isPending?<span role="status">{t("team.subscriptionRequired")}</span>:null}
			</label>:null}
		</div>;
	};
	const current: Run | undefined = status.data?.state !== "idle" ? status.data : undefined;
	const observedState = (state: string): string => {
		switch (state) {
			case "waiting": return t("team.workflowWaiting");
			case "dispatching": return t("team.workflowDispatching");
			case "dispatched": return t("team.workflowDispatched");
			case "completed": return t("team.workflowDone");
			case "blocked": return t("team.workflowBlockedStage");
			default: return t("team.workflowUnverifiedStage");
		}
	};
 const runDetails = current ? <>
		<p className="text-muted-foreground">{current.detail}</p>
			<p className="text-muted-foreground">{t("team.workflowTurns", { count: current.turnIds.length })}</p>
   {current.reviewVerdict?<p className="font-medium">{t("team.workflowAdvisoryReview",{verdict:current.reviewVerdict})}</p>:null}
   {current.stages?.length ? current.stages.map(stage=><div key={stage.sessionId} className="flex flex-wrap justify-between gap-2">
    <span>{members.get(stage.memberId)??stage.memberId} · {stage.harness}{stage.model?" · "+stage.model:""}{stage.reasoningEffort?" · "+stage.reasoningEffort:""}</span>
    <span>{observedState(stage.state)}</span>
   </div>) : (current.participants??[current.architect,current.developer,current.reviewer]).map((id,i)=>{const session=active.find(s=>s.id===id);return <div key={id} className="flex flex-wrap justify-between gap-2"><span>{members.get(session?.teamMemberId??"")??id} · {session?.harness??t("team.usageUnknown")}</span><span>{current.state==="completed"?t("team.workflowDone"):current.turnIds[i]?t("team.workflowDispatched"):t("team.workflowWaiting")}</span></div>;})}
	</> : null;
	const content = <>
  {planning ? <>
  <p className="text-sm text-muted-foreground">{t(inline ? "team.collaborationDescription" : "team.workflowDescription")}</p>
		<Button type="button" size="sm" variant="secondary" disabled={editingBlocked} onClick={()=>{setOverrides(undefined);setAccountOverrides([]);change();}}>{t("team.workflowRecommend")}</Button>
  {inline ? <>
   {values.map((_,i)=><div key={i} className="flex items-end gap-2"><div className="min-w-0 flex-1">{picker(t(i===values.length-1?"team.collaborationReviewer":i===1&&implement?"team.collaborationImplementer":"team.collaborationParticipant",{count:i+1}),i,i===1&&implement&&!parallel)}</div><Button size="sm" variant="quiet" disabled={editingBlocked||values.length<=(implement?3:2)} onClick={()=>{setOverrides(values.filter((_,j)=>j!==i));setAccountOverrides(values.map((_,j)=>accountOverrides[j]??"").filter((_,j)=>j!==i));change();}}>{t("team.collaborationRemove")}</Button></div>)}
   <Button size="sm" variant="secondary" disabled={editingBlocked||values.length>=6} onClick={()=>{const next=[...values];next.splice(next.length-1,0,"");const nextAccounts=values.map((_,i)=>accountOverrides[i]??"");nextAccounts.splice(nextAccounts.length-1,0,"");setOverrides(next);setAccountOverrides(nextAccounts);change();}}>{t("team.collaborationAdd")}</Button>
  </> : <>
  {picker(t("team.workflowArchitect"),0)}
  {picker(t("team.workflowDeveloper"),1,implement && !parallel)}
  {picker(t("team.workflowReviewer"),2)} </>}
		<Button type="button" variant="secondary" disabled={blocked || !active.some(s=>s.id===architect)} onClick={() => void probe()}>{t("team.probe")}</Button>
		{probeResult ? <div role="status" className="space-y-1 rounded-md border p-3 text-sm"><p>{probeResult.detail}</p><p>{t("team.probeStatus", { inventory: t(probeResult.inventoryKnown ? (probeResult.advertised ? "team.probeAdvertised" : "team.probeMissing") : "team.probeUnknown"), result: t(probeResult.callSucceeded ? "team.probePassed" : "team.probeCallFailed") })}</p>{probeResult.callSucceeded ? <p>{t("team.probeCounts", { nodes: probeResult.nodes, edges: probeResult.edges })}</p> : null}</div> : null}
		{!inline ? <label className="text-sm">{t("team.workflowGoal")}<Textarea value={goal} maxLength={2000} disabled={editingBlocked} onChange={(event) => { setGoal(event.target.value); change(); }} /></label> : null}
		<label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={parallel} disabled={editingBlocked} onChange={event=>{ setParallel(event.target.checked);setImplement(false);setOverrides(undefined);setAccountOverrides([]);change(); }} />{t(inline?"team.collaborationParallel":"team.workflowParallel")}</label>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={implement} disabled={editingBlocked || parallel} onChange={(event) => { setImplement(event.target.checked); setOverrides(undefined);setAccountOverrides([]); change(); }} />{t(inline?"team.collaborationWrite":"team.workflowImplement")}</label>
		<p className="text-sm text-muted-foreground">{t(inline?"team.collaborationLimit":"team.workflowLimit",{count:values.length})}</p><p className="text-xs text-muted-foreground">{t("team.workflowMixedBoundary")}</p>
		<div className="flex flex-wrap gap-2">
			<Button type="button" disabled={!allowed} onClick={() => void start()}>{t(initialization.current ? "team.workflowRetry" : inline ? "team.collaborationStart" : "team.workflowStart")}</Button>
			{inline ? <Button size="sm" variant="secondary" disabled={pending||Boolean(initialization.current)} onClick={onClose}>{t("team.collaborationClose")}</Button> : null}
		</div>
		</> : null}
  <div className={inline ? "flex flex-wrap items-center gap-2" : "space-y-2"}>
  {running ? <Button type="button" variant="secondary" disabled={pending} onClick={() => void cancel()}>{t("team.workflowStop")}</Button> : null}
  {pending && starting.current ? <p role="status" className="text-sm text-muted-foreground">{t("team.workflowInitializing")}</p> : null}
    {current ? inline ? <Popover>
      <PopoverTrigger asChild><Button type="button" size="sm" variant="quiet">{t("team.workflowStatus", { state: current.state, stage: current.stage, count: current.participants?.length ?? 3 })}</Button></PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-96 max-w-(--radix-popover-content-available-width) max-h-(--radix-popover-content-available-height) overflow-y-auto">
        <div className="space-y-1 p-3 text-sm">{runDetails}</div>
      </PopoverContent>
    </Popover> : <div role="status" className="space-y-1 rounded-md border p-3 text-sm">
      <div className="font-medium">{t("team.workflowStatus", { state: current.state, stage: current.stage, count: current.participants?.length ?? 3 })}</div>
      {runDetails}
    </div> : null}
    </div>
		{notice || status.isError || workforce.isError || accounts.isError ? <p role="alert" className="text-sm text-destructive">{notice || t(accounts.isError ? "team.subscriptionRequired" : "team.workflowLoadFailed")}</p> : null}
	</>;
 return inline ? <div className="space-y-2">{content}</div> : <ProjectSettingsSection title={t("team.workflowTitle")}>{content}</ProjectSettingsSection>;
}

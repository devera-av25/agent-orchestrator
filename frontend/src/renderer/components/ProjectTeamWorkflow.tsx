import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ProjectSettingsSection } from "@aoagents/product-ui";
import type { components } from "../../api/schema";
import { apiClient, apiErrorMessage } from "../lib/api-client";
import { Button } from "./ui/button";
import { recommendWorkflowParticipants, teamProviderForHarness } from "../lib/workforce-routing";
import { Textarea } from "./ui/textarea";

type Project = components["schemas"]["Project"];
type Session = components["schemas"]["ControllersSessionView"];
type Request = components["schemas"]["ChatTeamWorkflowRequest"];
type Run = components["schemas"]["ChatTeamWorkflow"];

export function ProjectTeamWorkflow({ project, sessions, initialGoal = "" }: { project: Project; sessions: Session[]; initialGoal?: string }) {
	const { t } = useTranslation();
	const eligible = sessions.filter(s => s.harness === "codex" && !s.isTerminated && !s.hibernatedAt && s.provisionState !== "failed" && s.provisionState !== "provisioning");
 const recommended = recommendWorkflowParticipants((project.config?.teamMembers??[]).filter(m=>!m.archived).map(member=>({member,sessionId:eligible.find(s=>s.teamMemberId===member.id)?.id})));
 const [architect, setArchitect] = useState(initialGoal ? recommended.architect : "");
 const [developer, setDeveloper] = useState(initialGoal ? recommended.developer : "");
 const [reviewer, setReviewer] = useState(initialGoal ? recommended.reviewer : "");
 const [goal, setGoal] = useState(initialGoal);
	const [implement, setImplement] = useState(false);
 const [parallel, setParallel] = useState(Boolean(initialGoal));
	const [pending, setPending] = useState(false);
	const [notice, setNotice] = useState("");
	const [probeResult, setProbeResult] = useState<components["schemas"]["PortsTeamKnowledgeProbe"] | undefined>(undefined);
	const request = useRef<Request | undefined>(undefined);
	const status = useQuery({
		queryKey: ["team-workflow", project.id],
		queryFn: async () => {
			const { data, error } = await apiClient.GET("/api/v1/projects/{id}/team-workflow", { params: { path: { id: project.id } } });
			if (error || !data) throw new Error(t("team.workflowLoadFailed"));
			return data;
		},
		refetchInterval: 2000,
	});
	const members = new Map((project.config?.teamMembers ?? []).filter((member) => !member.archived).map((member) => [member.id, member.name]));
	const active = sessions.filter((session) => Boolean(teamProviderForHarness(session.harness)) && session.teamMemberId && members.has(session.teamMemberId) && !session.isTerminated && !session.hibernatedAt && session.provisionState !== "failed" && session.provisionState !== "provisioning");
	const chosen = [architect, developer, reviewer].map((id,stage) => active.find((session) => session.id === id && (session.harness==="codex" || (stage===1 && implement && !parallel)))?.teamMemberId);
	const running = status.data?.state === "running";
	const blocked = pending || running || status.isLoading || status.isError;
	const allowed = !blocked && chosen.every(Boolean) && new Set(chosen).size === 3 && goal.trim().length > 0;
	const change = () => { request.current = undefined; setNotice(""); setProbeResult(undefined); };
	const probe = async () => {
		if (!architect || blocked) return;
		setPending(true); setNotice(""); setProbeResult(undefined);
		try {
			const { data, error } = await apiClient.POST("/api/v1/sessions/{sessionId}/team-knowledge/probe", { params: { path: { sessionId: architect } } });
			if (error || !data) throw new Error(apiErrorMessage(error, t("team.probeFailed")));
			setProbeResult(data);
		} catch (err) { setNotice(apiErrorMessage(err, t("team.probeFailed"))); }
		finally { setPending(false); }
	};
	const start = async () => {
		if (!allowed) return;
		const body: Request = request.current ?? { id: crypto.randomUUID(), architect, developer, reviewer, goal: goal.trim(), implement, ...(parallel ? {parallel:true} : {}) };
		request.current = body;
		setPending(true);
		setNotice("");
		try {
			const { data, error } = await apiClient.POST("/api/v1/projects/{id}/team-workflow", { params: { path: { id: project.id } }, body });
			if (error || !data) throw new Error(error && "message" in error && typeof error.message === "string" ? error.message : t("team.workflowStartFailed"));
			request.current = undefined;
			await status.refetch();
		} catch (error) { setNotice(error instanceof Error ? error.message : t("team.workflowStartFailed")); }
		finally { setPending(false); }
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
	const picker = (label: string, value: string, set: (id: string) => void, allowMixed = false) => <label className="flex flex-col gap-1 text-sm">{label}
		<select className="rounded-md border bg-background p-2" value={value} disabled={blocked} onChange={(event) => { set(event.target.value); change(); }}>
			<option value="">{t("team.chooseAgent")}</option>
			{active.filter(session=>session.harness==="codex"||allowMixed).map((session) => <option key={session.id} value={session.id}>{members.get(session.teamMemberId ?? "")} · {active.filter(s => s.teamMemberId === session.teamMemberId).length > 1 ? session.id + " · " : ""}{session.harness} · {session.displayStatus}</option>)}
		</select>
	</label>;
	const current: Run | undefined = status.data?.state !== "idle" ? status.data : undefined;
	return <ProjectSettingsSection title={t("team.workflowTitle")}>
		<p className="text-sm text-muted-foreground">{t("team.workflowDescription")}</p>
		<Button type="button" size="sm" variant="secondary" disabled={blocked} onClick={()=>{setArchitect(recommended.architect);setDeveloper(recommended.developer);setReviewer(recommended.reviewer);change();}}>{t("team.workflowRecommend")}</Button>
  {picker(t("team.workflowArchitect"), architect, setArchitect)}
		<Button type="button" variant="secondary" disabled={blocked || !architect} onClick={() => void probe()}>{t("team.probe")}</Button>
		{probeResult ? <div role="status" className="space-y-1 rounded-md border p-3 text-sm"><p>{probeResult.detail}</p><p>{t("team.probeStatus", { inventory: t(probeResult.inventoryKnown ? (probeResult.advertised ? "team.probeAdvertised" : "team.probeMissing") : "team.probeUnknown"), result: t(probeResult.callSucceeded ? "team.probePassed" : "team.probeCallFailed") })}</p>{probeResult.callSucceeded ? <p>{t("team.probeCounts", { nodes: probeResult.nodes, edges: probeResult.edges })}</p> : null}</div> : null}
		{picker(t("team.workflowDeveloper"), developer, setDeveloper, implement && !parallel)}
		{picker(t("team.workflowReviewer"), reviewer, setReviewer)}
		<label className="text-sm">{t("team.workflowGoal")}<Textarea value={goal} maxLength={2000} disabled={blocked} onChange={(event) => { setGoal(event.target.value); change(); }} /></label>
		<label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={parallel} disabled={blocked} onChange={event=>{ setParallel(event.target.checked);setImplement(false);if(active.find(s=>s.id===developer)?.harness!=="codex") setDeveloper("");change(); }} />{t("team.workflowParallel")}</label>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={implement} disabled={blocked || parallel} onChange={(event) => { setImplement(event.target.checked); if(!event.target.checked && active.find(s=>s.id===developer)?.harness!=="codex") setDeveloper(""); change(); }} />{t("team.workflowImplement")}</label>
		<p className="text-sm text-muted-foreground">{t("team.workflowLimit")}</p><p className="text-xs text-muted-foreground">{t("team.workflowMixedBoundary")}</p>
		<div className="flex flex-wrap gap-2">
			<Button type="button" disabled={!allowed} onClick={() => void start()}>{t(request.current ? "team.workflowRetry" : "team.workflowStart")}</Button>
			{running ? <Button type="button" variant="secondary" disabled={pending} onClick={() => void cancel()}>{t("team.workflowStop")}</Button> : null}
		</div>
		{current ? <div role="status" className="space-y-1 rounded-md border p-3 text-sm">
			<div className="font-medium">{t("team.workflowStatus", { state: current.state, stage: current.stage })}</div>
			<p className="text-muted-foreground">{current.detail}</p>
			<p className="text-muted-foreground">{t("team.workflowTurns", { count: current.turnIds.length })}</p>
   {[current.architect,current.developer,current.reviewer].map((id,i)=>{const session=active.find(s=>s.id===id);return <div key={id} className="flex flex-wrap justify-between gap-2"><span>{members.get(session?.teamMemberId??"")??id} · {session?.harness??t("team.usageUnknown")}</span><span>{current.state==="completed"?t("team.workflowDone"):current.turnIds[i]?session?.displayStatus??t("team.workflowDispatched"):t("team.workflowWaiting")}</span></div>;})}
		</div> : null}
		{notice || status.isError ? <p role="alert" className="text-sm text-destructive">{notice || t("team.workflowLoadFailed")}</p> : null}
	</ProjectSettingsSection>;
}

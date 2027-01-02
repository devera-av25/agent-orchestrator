import { UnifiedDiffRows } from "./chat/UnifiedDiffRows";
import { apiRepositoryRequest, splitRepositoryResponse, repositoryLabels, type RepositoryOptions, type RepositoryMode } from "../lib/api-repository";
import { useEffect, useRef, useState } from "react";
import { useUiStore } from "../stores/ui-store";
import { ChatLinkProvider, ChatMarkdown } from "./chat/ChatMarkdown";
import { useAPIProviders } from "./APIProviderSettings";
import { useWorkforce } from "./GlobalWorkforce";
import { collaborationRecommended, recommendRecipient, nativeSubscription, subscriptionAccount, subscriptionBindingAllowed, teamProviderForHarness, teamHarnessForProvider, type TeamProvider } from "../lib/workforce-routing";
import { safeTeamSettings, routeSettingsMatch } from "../lib/team-routing";
import { useSettings } from "../hooks/useSettings";
import { TeamExecutionPolicy } from "./TeamExecutionPolicy";
import { applyExecutionRoute, chooseExecutionAccount, effectiveExecutionPolicy, daemonExecutionPolicy, mergeExecutionPolicies, resolveDaemonExecutionPolicy, policyProvider, providerConfigModels, resolveExecutionRoute, type ExecutionPolicy, type ExecutionPolicyOverride } from "../lib/execution-routing";
import { apiContinuityText, chooseHandoffAccount, continuityText, handoffRequested, idleForHandoff, latestAPIContinuity, latestContinuitySource, localTeamSession, originalTeamText } from "../lib/team-continuity";
import type { NativeTeamModel } from "../lib/team-routing";
import { ProjectTeamRouting } from "./ProjectTeamRouting";
import { ProjectTeamUsage } from "./ProjectTeamUsage";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { create } from "zustand";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ProjectSettingsSection } from "@aoagents/product-ui";
import type { components } from "../../api/schema";
import { apiClient, apiErrorMessage } from "../lib/api-client";
import { Button } from "./ui/button";
import { Textarea } from "./ui/textarea";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { ProjectTeamWorkflow } from "./ProjectTeamWorkflow";

type Project = components["schemas"]["Project"];
type Snapshot = components["schemas"]["ConversationSnapshotResponse"];
type Session = components["schemas"]["ControllersSessionView"];
type Message = components["schemas"]["ConversationMessageResponse"];
const GROUP = "ao-team-group-";
const DIRECT = "ao-team-dm-";

type Composer = {
	group: boolean;
 apiMode?: boolean;
 repo?: RepositoryOptions;
 apiProvider?: string;
 apiModel?: string;
 apiEffort?: string;
 apiReceipt?: {id:string; signature:string; wireText:string};
 target: string;
	draft: string;
	pending: boolean;
	notice: string;
	lastRecipient?: string;
	forwarding?: boolean;
 planDraft?: string;
	receipt?: { target: string; text: string; group: boolean; id: string; secure?: boolean; autoRoute?: boolean; policy?: ExecutionPolicy; accountId?: string; wireText?: string; submitted?: boolean };
 executionOverride?: {member: string; policy: ExecutionPolicyOverride};
 inactiveChannel?: ChannelDraft;
};
type ChannelDraft = Pick<Composer, "draft" | "target" | "notice" | "receipt" | "forwarding" | "executionOverride">;
const emptyChannel: ChannelDraft = {draft:"",target:"",notice:"",receipt:undefined,forwarding:undefined,executionOverride:undefined};
const initialComposer: Composer = { group: true, target: "", draft: "", pending: false, notice: "" };
export const useTeamChatComposers = create<{ projects: Map<string, Composer> }>(() => ({ projects: new Map() }));

export function teamChatMessages(snapshot: Snapshot, group: boolean): Message[] {
	const directTurns = new Set(snapshot.messages.filter((item) => item.role === "user" && item.clientMessageId?.startsWith(DIRECT)).map((item) => item.turnId).filter(Boolean));
	const groupTurns = new Set(snapshot.messages.filter((message) => message.role === "user" && message.clientMessageId?.startsWith(GROUP)).map((message) => message.turnId).filter(Boolean));
	return snapshot.messages.filter((message) => {
		if (group) return (message.role === "user" && message.clientMessageId?.startsWith(GROUP)) || (message.role === "assistant" && groupTurns.has(message.turnId));
		return (message.role === "user" && message.clientMessageId?.startsWith(DIRECT)) || (message.role === "assistant" && directTurns.has(message.turnId));
	});
}

export function ProjectTeamChat({ project, workspace = false }: { project: Project; workspace?: boolean }) {
	const { t } = useTranslation();
 const repoLabel = (key: string) => t(key, {defaultValue:repositoryLabels[key]});
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const [routing, setRouting] = useState(false);
	const [launchAccount, setLaunchAccount] = useState("");
 const [launchProvider, setLaunchProvider] = useState<""|TeamProvider>("");
	const [panel, setPanel] = useState<"usage" | null>(null);
	const feedRef = useRef<HTMLDivElement>(null);
	const stickToEnd = useRef(true);
 const [awayFromLatest,setAwayFromLatest] = useState(false);
	const composer = useTeamChatComposers((state) => state.projects.get(project.id) ?? initialComposer);
	const { group, target: manualTarget, draft, pending, notice, planDraft } = composer;
 const planning = planDraft !== undefined;
	const workforce = useWorkforce(workspace);
	const preferences = useSettings();
	const concise = t("team.conciseInstruction");
	const update = (patch: Partial<Composer>) => useTeamChatComposers.setState((state) => {
		const projects = new Map(state.projects);
		projects.set(project.id, { ...(projects.get(project.id) ?? initialComposer), ...patch });
		return { projects };
	});
	const switchChannel = (nextGroup: boolean) => {
  const current = useTeamChatComposers.getState().projects.get(project.id) ?? initialComposer;
  if (current.pending || current.planDraft !== undefined) return;
  setPanel(null);
  if (current.group === nextGroup) return;
  const {draft,target,notice,receipt,forwarding,executionOverride} = current;
  setRouting(false); setLaunchAccount(""); setLaunchProvider("");
  stickToEnd.current=true; setAwayFromLatest(false);
  update({...emptyChannel,...current.inactiveChannel,group:nextGroup,inactiveChannel:{draft,target,notice,receipt,forwarding,executionOverride}});
 };
 const members = project.config?.teamMembers ?? [];
	const byID = new Map(members.map((member) => [member.id, member]));
	const list = useQuery({
		queryKey: ["team-chat-sessions", project.id],
		queryFn: async () => {
			const { data, error } = await apiClient.GET("/api/v1/sessions", { params: { query: { project: project.id, kind: "worker" } } });
			if (error || !data) throw new Error(apiErrorMessage(error, t("team.chatLoadFailed")));
			return data.sessions;
		},
		refetchInterval: 5000,
	});
	const sessions = (list.data ?? []).filter((session) => session.teamMemberId && byID.has(session.teamMemberId) && Boolean(teamProviderForHarness(session.harness)) && session.mode === "chat").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
	const recent = sessions.slice(0, 32);
	const candidates = [...members.filter(m=>!m.archived).map(member=>({member,sessionId:recent.find(s=>s.teamMemberId===member.id&&!s.isTerminated)?.id})),
		...(workforce.data?.members ?? []).filter(member=>!member.archived&&!members.some(m=>m.id===member.id || m.name.toLowerCase()===member.name.toLowerCase())).map(member=>({member,sessionId:undefined}))];
	const auto = workspace && group && !manualTarget;
	const apiMode = Boolean(workspace && group && composer.apiMode);
 const collaboration = !apiMode && auto && !composer.forwarding && collaborationRecommended(draft);
 const suggested = auto && !composer.forwarding && !collaboration ? recommendRecipient(draft,candidates,composer.lastRecipient) ?? (draft.trim() && !/@\S/.test(draft) ? recommendRecipient("Implement a feature",candidates) : undefined) : undefined;
	const apiRegistry = useAPIProviders(Boolean(workspace && (group || panel === "usage")));
 const apiHistory = useQuery({queryKey:["team-api-history",project.id],enabled:Boolean(workspace && (group || panel === "usage")),retry:false,refetchInterval:5000,queryFn:async()=>{
  const {data,error}=await apiClient.GET("/api/v1/projects/{id}/api-team-messages",{params:{path:{id:project.id}}});
  if(error||!data) throw new Error(t("team.apiSaveFailed")); return data;
 }});
 const apiRows=group&&workspace?(apiHistory.data?.receipts??[]):[];
 const apiProviders=(apiRegistry.data?.providers??[]).filter(p=>p.enabled);
 const apiProvider=apiProviders.find(p=>p.id===composer.apiProvider);
 const apiModels=apiProvider?.models??[];
 const apiEfforts=[...new Set(apiModels.filter(m=>!composer.apiModel||m.id===composer.apiModel).flatMap(m=>m.efforts))];
 const target = manualTarget || suggested?.sessionId || (suggested ? "member:"+suggested.member.id : "");
	const dormant = target.startsWith("member:") ? candidates.find(c=>c.member.id===target.slice(7))?.member : undefined;
	const launchAccounts = useQuery({
		queryKey:["team-workforce-accounts"], enabled:Boolean(workspace),retry:false,
		queryFn:async()=>{const {data,error}=await apiClient.GET("/api/v1/agents/accounts",{params:{query:{cached:true}}});if(error||!data)throw new Error(t("team.subscriptionRequired"));return data.accounts;},
	});
	const readyToLaunch = Boolean(workspace && dormant && !list.isError && !list.isLoading && (members.length<32 || members.some(m=>m.id===dormant.id)) && launchAccounts.data?.some(a=>subscriptionAccount(a)&&(!launchProvider||a.provider===launchProvider)&&(!launchAccount||a.id===launchAccount)));

	const providerCatalog = useQuery({queryKey:["team-provider-catalog"], enabled:Boolean(workspace), retry:false, queryFn:async()=>{const {data,error}=await apiClient.GET("/api/v1/agents");if(error||!data)throw new Error(t("team.routeUnavailable"));return data;}});
 const visible = panel ? [] : group ? recent : recent.filter((session) => session.id === target || (dormant && session.teamMemberId === dormant.id));
	const historyQuery = (sessionID: string) => ({
		queryKey: ["team-chat-page", project.id, sessionID],
		queryFn: async () => {
			const { data, error } = await apiClient.GET("/api/v1/sessions/{sessionId}/conversation", { params: { path: { sessionId: sessionID }, query: { limit: 100, outputLimit: 64 } } });
			if (error || !data) throw new Error(apiErrorMessage(error, t("team.chatLoadFailed")));
			if (data.sessionId !== sessionID) throw new Error(t("team.chatWrongSession"));
			return data;
		},
		refetchInterval: 5000,
	});
	const pages = useQueries({ queries: visible.map((session) => historyQuery(session.id)) });
	const histories = new Map(pages.flatMap((page) => !page.isError && page.data ? [[page.data.sessionId, page.data] as const] : []));
	const rows = visible.flatMap((session) => {
		const snapshot = histories.get(session.id);
		return snapshot ? teamChatMessages(snapshot, group).map((message) => ({ session, message })) : [];
	}).sort((a, b) => a.message.createdAt.localeCompare(b.message.createdAt) || a.session.id.localeCompare(b.session.id) || a.message.sequence - b.message.sequence);
	useEffect(() => {
		if (!composer.lastRecipient && group) {
			const last = [...rows].reverse().find(row=>row.message.role==="user"&&row.message.clientMessageId?.startsWith(GROUP));
			if(last) update({lastRecipient:last.session.id});
		}
	}, [rows.length,group,composer.lastRecipient]);
	useEffect(() => {
		const feed = feedRef.current;
		if (feed && stickToEnd.current) feed.scrollTop = feed.scrollHeight;
	}, [rows.length, group, target, panel, routing, rows.at(-1)?.message.text, apiRows.length, apiRows.at(-1)?.status]);
	const selected = recent.find((session) => session.id === target);
	const readiness = useQuery({
		queryKey: ["team-chat-readiness", project.id, target],
		enabled: Boolean(selected) && !panel,
		queryFn: async () => {
			const { data, error } = await apiClient.GET("/api/v1/sessions/{sessionId}/conversation", { params: { path: { sessionId: target }, query: { limit: 1 } } });
			if (error || !data) throw new Error(apiErrorMessage(error, t("team.chatLoadFailed")));
			if (data.sessionId !== target) throw new Error(t("team.chatWrongSession"));
			return data;
		},
		refetchInterval: 5000,
		retry: false,
	});
	const memberName = (session: Session) => byID.get(session.teamMemberId ?? "")?.name ?? session.displayName ?? session.id;
	const snapshot = readiness.data;
	const identity = selected?.teamMemberId ?? dormant?.id ?? "";
	const persistedPolicy = useQuery({
  queryKey:["team-execution-policy",project.id,identity],
  enabled:Boolean(workspace&&identity),retry:false,
  queryFn:()=>daemonExecutionPolicy(project.id,identity),
 });
 let policy: ExecutionPolicy = {};
	let policyError = "";
	try {
		if(identity) {
   const message=composer.executionOverride?.member===identity?composer.executionOverride.policy:undefined;
   if(workspace) {
    if(persistedPolicy.isError)policyError=t("team.executionSaveFailed");
    else if(!persistedPolicy.data)policyError=t("team.chatChecking");
    else policy=mergeExecutionPolicies(persistedPolicy.data.policy,message??{});
   } else policy=effectiveExecutionPolicy(project.id,identity,message);
  }
		if(selected && !(auto && handoffRequested(draft)) && policyProvider(policy) && policyProvider(policy)!==teamProviderForHarness(selected.harness)) policyError=t("team.routeUnavailable");
	} catch { policyError=t("team.executionSaveFailed"); }
	const routePreview = useQuery({
		queryKey: ["team-live-models", target], enabled: Boolean(workspace && selected && snapshot?.controller==="ready" && draft.trim() && !panel), retry:false,
		queryFn: async()=>{
			const provider=teamProviderForHarness(selected?.harness??"");
			if(provider && provider!=="codex") {
				const {data,error}=await apiClient.GET("/api/v1/sessions/{sessionId}/conversation/config-options",{params:{path:{sessionId:target}}});
				if(error||!data?.options||!snapshot)throw new Error(t("team.routeUnavailable"));
				return {models:providerConfigModels(data.options),selected:snapshot.settings};
			}
			const {data,error}=await apiClient.GET("/api/v1/sessions/{sessionId}/conversation/models",{params:{path:{sessionId:target}}});
			if(error||!data)throw new Error(t("team.routeUnavailable"));return data;
		},
	});
	let preview: ReturnType<typeof resolveExecutionRoute> | undefined;
	try {
		if(workspace && !(auto && handoffRequested(draft)) && snapshot && routePreview.data && routeSettingsMatch(routePreview.data.selected,snapshot.settings)) preview=resolveExecutionRoute(draft,teamProviderForHarness(selected?.harness??"")??"codex",routePreview.data.models.filter(m=>!preferences.settings?.harnessDefaults?.[teamHarnessForProvider(teamProviderForHarness(selected?.harness??"")??"codex")]?.disabledModels?.includes(m.id)),snapshot.settings,policy);
	} catch { /* exact error is checked at dispatch */ }

	const blocker = pending ? t("team.chatSending")
		: !target ? (auto && draft.trim() ? t("team.autoAmbiguous") : t("team.chatChooseRecipient"))
		: policyError ? policyError
		: list.isError ? apiErrorMessage(list.error, t("team.chatLoadFailed"))
		: dormant ? (!readyToLaunch ? t("team.chatRecipientUnavailable") : !draft.trim() ? t("team.chatEmpty") : "")
		: !selected ? t("team.chatRecipientUnavailable")
		: byID.get(selected.teamMemberId ?? "")?.archived ? t("team.chatArchived")
		: selected.isTerminated ? t("team.chatTerminated")
		: selected.hibernatedAt ? t("team.chatHibernated")
		: selected.provisionState === "failed" || selected.provisionState === "provisioning" ? t("team.chatProvision", { state: selected.provisionState })
		: readiness.isError ? apiErrorMessage(readiness.error, t("team.chatLoadFailed"))
		: !snapshot || snapshot.sessionId !== target ? t("team.chatChecking")
		: snapshot.controller !== "ready" && snapshot.controller !== "busy" && !(workspace && snapshot.controller === "stopped" && safeTeamSettings(snapshot.settings)) ? t(snapshot.controller === "stopped" ? "team.chatStopped" : "team.chatController", { state: snapshot.controller })
		: snapshot.settings.approvalMode !== "accept-edits" ? t("team.chatApproval", { mode: snapshot.settings.approvalMode ?? "default" })
		: snapshot.settings.fastMode ? t("team.chatFast")
		: snapshot.settings.planMode ? t("team.chatPlan")
		: !draft.trim() ? t("team.chatEmpty")
		: "";
	const choose = (id: string) => { setRouting(false); setLaunchAccount(""); setLaunchProvider(""); stickToEnd.current = true; setAwayFromLatest(false); update({ target: id, notice: "", forwarding:false, executionOverride:undefined }); };
	const refresh = async () => {
		await Promise.all([list.refetch(), ...(selected ? [readiness.refetch(), queryClient.invalidateQueries({ queryKey: historyQuery(selected.id).queryKey })] : [])]);
	};
	const canResume = Boolean(selected && !list.isError && !readiness.isError && snapshot?.sessionId === target && snapshot.controller === "stopped" && !selected.isTerminated && !selected.hibernatedAt && !byID.get(selected.teamMemberId ?? "")?.archived && selected.provisionState !== "failed" && selected.provisionState !== "provisioning" && snapshot.settings.approvalMode === "accept-edits" && !snapshot.settings.fastMode && !snapshot.settings.planMode);
	const resume = async () => {
		const current = useTeamChatComposers.getState().projects.get(project.id);
		if (!canResume || pending || !current || current.pending || current.target !== manualTarget) return;
		update({ pending: true, notice: "" });
		try {
			const { error } = await apiClient.POST("/api/v1/sessions/{sessionId}/resume-agent", { params: { path: { sessionId: target } } });
			if (error) throw new Error(apiErrorMessage(error, t("team.resumeFailed")));
			update({ notice: t("team.resumeRequested") });
		} catch (error) {
			update({ notice: apiErrorMessage(error, t("team.resumeFailed")) });
		} finally {
			try { await refresh(); } finally { update({ pending: false }); }
		}
	};
	const cancelQueued = async (sessionId: string, turnId: string) => {
  if (pending) return;
  update({pending:true,notice:""});
  try {
   const {error}=await apiClient.POST("/api/v1/sessions/{sessionId}/conversation/turns/{turnId}/cancel",{params:{path:{sessionId,turnId}}});
   if(error) throw new Error(apiErrorMessage(error,t("team.queueActionFailed")));
   update({notice:t("team.queueCancelled")});
  } catch(error) {update({notice:apiErrorMessage(error,t("team.queueActionFailed"))});}
  finally {try {await queryClient.invalidateQueries({queryKey: ["team-chat-page",project.id]});await refresh();} finally {update({pending:false});}}
 };
 const queueOrder = (history: Snapshot) => history.turns.filter(turn=>turn.state==="queued").sort((a,b)=>a.requestedAt.localeCompare(b.requestedAt)).map(turn=>turn.id);
 const canMoveEarlier = (history: Snapshot | undefined, turnId: string) => {
  if (!history) return false;
  const order=queueOrder(history);
  const index=order.indexOf(turnId);
  return index>0 && teamChatMessages(history,group).some(m=>m.role==="user"&&m.turnId===order[index-1]&&!m.clientMessageId?.startsWith(GROUP+"workflow-")&&!m.clientMessageId?.startsWith(GROUP+"readonly-"));
 };
 const moveEarlier = async (sessionId: string, turnId: string) => {
  if(pending) return;
  update({pending:true,notice:""});
  try {
   const path={sessionId};
   const {data,error:readError}=await apiClient.GET("/api/v1/sessions/{sessionId}/conversation",{params:{path,query:{limit:100,outputLimit:64}}});
   if(readError||!data||data.sessionId!==sessionId||!canMoveEarlier(data,turnId)) throw new Error(t("team.queueActionFailed"));
   const order=queueOrder(data);
   const index=order.indexOf(turnId);
   [order[index-1],order[index]]=[order[index],order[index-1]];
   const {error}=await apiClient.POST("/api/v1/sessions/{sessionId}/conversation/queue/reorder",{params:{path},body:{turnIds:order}});
   if(error) throw new Error(apiErrorMessage(error,t("team.queueActionFailed")));
   update({notice:t("team.queueReordered")});
  } catch(error) {update({notice:apiErrorMessage(error,t("team.queueActionFailed"))});}
  finally {try {await queryClient.invalidateQueries({queryKey:["team-chat-page",project.id]});await refresh();} finally {update({pending:false});}}
 };
 const openChat = (sessionId: string) => void navigate({ to: "/projects/$projectId/sessions/$sessionId", params: { projectId: project.id, sessionId } });
	const mention = group ? draft.match(/(?:^|\s)@([^@\n]*)$/) : null;
	const mentionOptions = mention ? candidates.filter(c => c.member.name.toLowerCase().startsWith(mention[1].toLowerCase())) : [];
	const apiMember=selected?.teamMemberId??dormant?.id;
 const repoOptions = composer.repo ?? {};
 const repositoryWire = apiRepositoryRequest(draft, repoOptions);
 const sendAPI=async()=>{
  if(pending||!apiMode||!apiMember||!repositoryWire||repoOptions.reviewer===apiMember||!draft.trim()||!apiProviders.length||mentionOptions.length)return;
  const text=draft.trim();
  const signature=JSON.stringify([apiMember,composer.apiProvider??"",composer.apiModel??"",composer.apiEffort??"",repositoryWire]);
  const current=useTeamChatComposers.getState().projects.get(project.id);
  if(!current || current.pending || current.draft!==draft || !current.apiMode || !current.group) return;
  const retry=current.apiReceipt?.signature===signature?current.apiReceipt:undefined;
  const id=retry?.id??crypto.randomUUID();
  let wireText=retry?.wireText??repositoryWire;
  update({pending:true,notice:""});
  try{
   if(!retry && (!repoOptions.mode||repoOptions.mode==="chat") && handoffRequested(text)){
    const scoped=recent.filter(s=>localTeamSession(s,project.id,apiMember));
    const refreshed=new Map(await Promise.all(scoped.map(async s=>[s.id,await historyQuery(s.id).queryFn()] as const)));
    if(scoped.some(s=>{const h=refreshed.get(s.id);return !h||!idleForHandoff(h,s.id);})) throw new Error(t("team.apiHandoffBusy"));
    const source=latestContinuitySource(scoped,refreshed,project.id,apiMember,true);
    const history=await apiHistory.refetch();
    if(history.isError||!history.data) throw new Error(t("team.chatLoadFailed"));
    const prior=latestAPIContinuity(history.data.receipts,apiMember);
    if(source && (!prior || Date.parse(source.at)>Date.parse(prior.createdAt))){
     wireText=continuityText(text,source.session,source.history,project.id,apiMember,true,8000);
    }
   }
   update({apiReceipt:{id,signature,wireText}});
   const {data,error}=await apiClient.POST("/api/v1/projects/{id}/api-team-messages",{params:{path:{id:project.id}},body:{id,memberId:apiMember,providerId:composer.apiProvider??"",model:composer.apiModel??"",effort:composer.apiEffort??"",text:wireText,allowMetered:true}});
   if(error||!data) throw new Error(apiErrorMessage(error,t("team.apiSendFailed")));
   if(data.status==="pending") {
    update({notice:t("team.apiPending")});
    return;
   }
   update({draft:"",apiReceipt:undefined,repo:undefined,notice:data.status==="completed"?"":t("team.apiUncertain"),forwarding:false});
  }catch(error){update({notice:apiErrorMessage(error,t("team.apiSendFailed"))});}
  finally{update({pending:false});void apiHistory.refetch();}
 };
 const send = async () => {
		const current = useTeamChatComposers.getState().projects.get(project.id);
		if (planning || collaboration || blocker || mentionOptions.length || !current || current.pending || current.target !== manualTarget || current.draft !== draft || current.group !== group) return;
		const text = draft.trim();
		const prev = current.receipt;
		const retry = prev?.target === target && prev.text === text && prev.group === group ? prev : undefined;
		const id = retry?.id ?? (group ? GROUP : DIRECT) + crypto.randomUUID();
		const autoRoute = retry?.autoRoute ?? auto;
		let secure = retry?.secure ?? Boolean(workspace || policy.provider || policy.model || policy.effort);
		let executionPolicy = retry?.policy ?? policy;
		update({ receipt: { ...retry, target, text, group, id, secure, autoRoute, policy:executionPolicy }, pending: true, notice: "" });
		let sessionId = target;
		let requestedAccountId = retry?.accountId;
		let wireText = retry?.wireText ?? text;
		let ambiguous = Boolean(retry?.submitted ?? retry);
 let provider: TeamProvider = teamProviderForHarness(selected?.harness ?? "") ?? "codex";
		const loadContinuitySource = async (member: string) => {
			const scoped=recent.filter(s=>localTeamSession(s,project.id,member));
			const refreshed=new Map(await Promise.all(scoped.map(async s=>[s.id,await historyQuery(s.id).queryFn()] as const)));
			return latestContinuitySource(scoped,refreshed,project.id,member,group);
		};
		try {
   if(identity && !retry?.submitted) {
    executionPolicy=await resolveDaemonExecutionPolicy(project.id,identity,composer.executionOverride?.member===identity?composer.executionOverride.policy:undefined);
    secure=Boolean(workspace||executionPolicy.provider||executionPolicy.model||executionPolicy.effort);
    update({receipt:{...retry,target,text,group,id,secure,autoRoute,policy:executionPolicy}});
   }
   const logicalMember = dormant ?? (auto && selected && handoffRequested(text) && snapshot?.controller !== "busy" ? byID.get(selected.teamMemberId ?? "") : undefined);
			if (logicalMember && (!retry?.wireText || dormant || retry?.accountId)) {
				const {data: accounts,error: accountError} = await apiClient.GET("/api/v1/agents/accounts",{params:{query:{cached:true}}});
				const all = accounts?.accounts??[];
				if(accountError) throw new Error(t("team.subscriptionRequired"));
				const latest = handoffRequested(text) && !retry?.submitted ? await loadContinuitySource(logicalMember.id) : undefined;
				const source = latest?.session ?? selected ?? recent.find(s=>localTeamSession(s,project.id,logicalMember.id));
				const sourceProvider = teamProviderForHarness(source?.harness??"");
				const explicit = launchProvider||undefined;
				const locked = policyProvider(executionPolicy);
				let account = chooseExecutionAccount(all,executionPolicy,explicit,requestedAccountId||launchAccount||undefined);
				// A normal automatic request remains on its existing native session
				// unless a verified alternative is materially better or a lock requires it.
				if(!retry?.accountId && !explicit && !launchAccount && !locked && ((source && auto) || new Set(all.filter(subscriptionAccount).map(a=>a.provider)).size>1)) {
					const binding = source ? await apiClient.GET("/api/v1/agents/accounts/sessions/{sessionId}",{params:{path:{sessionId:source.id}}}) : undefined;
					const existing = binding && !binding.error && sourceProvider ? all.find(a=>a.id===binding.data?.[sourceProvider]) : undefined;
					const catalogs = new Map<TeamProvider,NativeTeamModel[]>();
					for(const candidate of new Set(all.filter(subscriptionAccount).map(a=>a.provider as TeamProvider))) {
						const harness=teamHarnessForProvider(candidate);
						const result=await apiClient.GET("/api/v1/agents/{agent}/models",{params:{path:{agent:harness},query:{catalogOnly:true}}});
						if(result.error||!result.data?.models) continue;
						catalogs.set(candidate,result.data.models.filter(m=>!m.unavailableReason&&!preferences.settings?.harnessDefaults?.[harness]?.disabledModels?.includes(m.id)).map(m=>({id:m.id,displayName:m.label,default:Boolean(m.isDefault),efforts:m.efforts,defaultEffort:m.defaultEffort})));
					}
					const recommended=chooseHandoffAccount(all,executionPolicy,text,catalogs,existing,explicit,launchAccount||undefined);
					if(auto && source && (!existing || !recommended) && (!locked || locked===sourceProvider)) account=undefined;
					else account=recommended;
					if(auto && source && (account?.id===existing?.id || (account?.provider===sourceProvider && !launchAccount))) account=undefined;
				}
				if(auto && selected && source && account?.provider===sourceProvider && !launchAccount) account=undefined;
				if(auto && selected && source && !account && sourceProvider) {
					sessionId=source.id;
					provider=sourceProvider;
				}
				if(!account && dormant) throw new Error(t("team.subscriptionRequired"));
				if(!account && locked && locked!==sourceProvider) throw new Error(t("team.routeUnavailable"));
				if(account) {
					requestedAccountId=account.id;
					provider=account.provider as TeamProvider;
					if(source && sourceProvider!==provider && !retry?.wireText && !handoffRequested(text)) throw new Error(t("team.handoffReadOnly"));
					update({receipt:{target,text,group,id,secure,autoRoute,policy:executionPolicy,accountId:requestedAccountId,wireText}});
					const {data: fresh,error: readError} = await apiClient.GET("/api/v1/projects/{id}",{params:{path:{id:project.id}}});
					if(readError||fresh?.status!=="ok"||!fresh.project||"resolveError" in fresh.project||fresh.project.id!==project.id) throw new Error(t("team.chatLoadFailed"));
					const p = fresh.project;
					const roster = p.config?.teamMembers ?? [];
					if(!roster.some(m=>m.id===logicalMember.id)) {
						const {data:saved,error:saveError}=await apiClient.PUT("/api/v1/projects/{id}/config",{params:{path:{id:p.id}},body:{baseRevision:p.configRevision,config:{...p.config,teamMembers:[...roster,logicalMember]}}});
						if(saveError||!saved?.project) throw new Error(apiErrorMessage(saveError,t("team.saveFailed")));
						queryClient.setQueryData(["project",p.id],saved.project);
					} else if(roster.find(m=>m.id===logicalMember.id)?.archived) throw new Error(t("team.chatArchived"));
					const reusable = source && sourceProvider!==provider && !retry?.wireText
						? recent.filter(s=>s.id!==source.id&&localTeamSession(s,project.id,logicalMember.id)&&teamProviderForHarness(s.harness)===provider)
						: [];
					let destination: string | undefined;
					for(const candidate of reusable) {
						const binding=await apiClient.GET("/api/v1/agents/accounts/sessions/{sessionId}",{params:{path:{sessionId:candidate.id}}});
						if(binding.error||binding.data?.[provider]!==requestedAccountId) continue;
						const history=await historyQuery(candidate.id).queryFn();
						if(idleForHandoff(history,candidate.id)&&safeTeamSettings(history.settings)) { destination=candidate.id; break; }
					}
					if(destination) sessionId=destination;
					else {
						ambiguous=true;
						const {data:created,error:launchError}=await apiClient.POST("/api/v1/orchestrators/delegate",{body:{projectId:p.id,brief:"",teamMemberId:logicalMember.id,clientRequestId:id,agent:teamHarnessForProvider(provider),mode:"chat",approvalMode:"accept-edits",accountId:account.id}});
						if(launchError||!created?.workerId) throw new Error(apiErrorMessage(launchError,t("team.resumeFailed")));
						sessionId=created.workerId;
						ambiguous=Boolean(retry?.submitted);
					}
					update({target:sessionId, receipt:{target:sessionId,text,group,id,secure,autoRoute,policy:executionPolicy,accountId:requestedAccountId,wireText}});
				}
			}
			if (secure) {
				const path = {sessionId};
				if (sessionId === target && !dormant && snapshot?.controller === "stopped") {
					const {error} = await apiClient.POST("/api/v1/sessions/{sessionId}/resume-agent",{params:{path}});
					if(error) throw new Error(apiErrorMessage(error,t("team.resumeFailed")));
				}
				let fresh: Snapshot | undefined;
				for(let attempt=0;attempt<30;attempt++) {
					const {data,error}=await apiClient.GET("/api/v1/sessions/{sessionId}/conversation",{params:{path,query:{limit:1}}});
					if(!error&&data?.sessionId===sessionId&&(data.controller==="ready"||data.controller==="busy")){fresh=data;break;}
					if(attempt===0 && sessionId!==target && data?.sessionId===sessionId && data.controller==="stopped" && safeTeamSettings(data.settings)) {
						const resumed=await apiClient.POST("/api/v1/sessions/{sessionId}/resume-agent",{params:{path}});
						if(resumed.error) throw new Error(t("team.resumeFailed"));
					}
					await new Promise(resolve=>setTimeout(resolve,1000));
				}
				if(!fresh||!safeTeamSettings(fresh.settings)) throw new Error(t("team.routeChanged"));
				if(requestedAccountId || dormant || provider!=="codex" || !nativeSubscription(fresh)) {
					const [binding,accounts]=await Promise.all([
						apiClient.GET("/api/v1/agents/accounts/sessions/{sessionId}",{params:{path}}),
						apiClient.GET("/api/v1/agents/accounts",{params:{query:{cached:true}}}),
					]);
					if(binding.error||accounts.error||(requestedAccountId&&binding.data?.[provider]!==requestedAccountId)||!subscriptionBindingAllowed(fresh,binding.data?.[provider],accounts.data?.accounts??[],provider)) throw new Error(t("team.subscriptionRequired"));
				}
				if(!preferences.settings||preferences.error) throw new Error(t("team.routeUnavailable"));
				await applyExecutionRoute(sessionId,provider,text,executionPolicy,fresh,preferences.settings.harnessDefaults?.[teamHarnessForProvider(provider)]?.disabledModels??[]);
				const member = logicalMember?.id ?? selected?.teamMemberId;
				if(member && handoffRequested(text) && !retry?.submitted && !ambiguous) {
					const scoped=recent.filter(s=>localTeamSession(s,project.id,member));
					if(scoped.some(s=>teamProviderForHarness(s.harness)!==provider)) {
						const source=await loadContinuitySource(member);
						if(source && source.session.id!==sessionId && teamProviderForHarness(source.session.harness)!==provider) {
							wireText=continuityText(text,source.session,source.history,project.id,member,group);
						}
					}
				}
			}
            if(secure && group && workspace && handoffRequested(text) && !retry?.submitted && !ambiguous) {
                const member=logicalMember?.id??selected?.teamMemberId;
                if(member && (apiProviders.length>0 || apiRows.length>0)) {
                    const history=await apiHistory.refetch();
                    if(history.isError||!history.data) throw new Error(t("team.chatLoadFailed"));
                    if(history.data.receipts.some(r=>r.memberId===member&&r.status==="pending")) throw new Error(t("team.apiHandoffBusy"));
                    const previous=latestAPIContinuity(history.data.receipts,member);
                    if(previous) {
                        const native=await loadContinuitySource(member);
                        if(!native || Date.parse(previous.createdAt)>Date.parse(native.at)) {
                            wireText=apiContinuityText(text,history.data.receipts,member,true);
                        }
                    }
                }
            }
			update({...(sessionId!==target?{target:sessionId}:{}),receipt:{target:sessionId,text,group,id,secure,autoRoute,policy:executionPolicy,accountId:requestedAccountId,wireText,submitted:true}});
			ambiguous=true;
			const { data, error } = await apiClient.POST("/api/v1/sessions/{sessionId}/conversation/messages", { params: { path: { sessionId }, }, body: { text: wireText, clientMessageId: id } });
			if (error || !data) throw new Error(apiErrorMessage(error, t("team.chatSendFailed")));
			update({ draft: "", receipt: undefined, ...(group?{lastRecipient:sessionId}:{}), forwarding:false, executionOverride:undefined, ...(autoRoute ? {target:""} : {}), notice: t(data.state==="queued"?"team.chatQueued":"team.chatSent") });
		} catch (error) {
			update(ambiguous ? { notice: t("team.chatDeliveryError", { detail: apiErrorMessage(error, t("team.chatSendFailed")) }) } : {receipt:undefined,notice:apiErrorMessage(error,t("team.chatSendFailed"))});
		} finally {
			try { await refresh(); } finally { update({ pending: false }); }
		}
	};
	const recipientPicker = <>
  {!panel && (recent.length > 0 || workspace) ? <label className={workspace ? "min-w-0 flex-1 text-sm" : "flex flex-col gap-1 text-sm"}><span className={workspace ? "sr-only" : undefined}>{t(group ? "team.mention" : "team.recipient")}</span>
			<select className="w-full min-w-0 rounded-md border bg-background p-2" disabled={pending} value={manualTarget} onChange={(event) => choose(event.target.value)}>
				<option value="">{t(workspace && group ? "team.autoAgent" : "team.chooseAgent")}</option>
				{recent.length ? <optgroup label={t("team.existingConversations")}>{recent.map((session) => <option key={session.id} value={session.id}>{group ? "@" : ""}{memberName(session)} · {session.harness} · {recent.filter(s => s.teamMemberId === session.teamMemberId).length > 1 ? session.id + " · " : ""}{session.id === target && snapshot ? snapshot.controller : session.displayStatus}</option>)}</optgroup> : null}
			{workspace && candidates.length ? <optgroup label={t("team.newProviderChat")}>{candidates.map(c=><option key={c.member.id} value={"member:"+c.member.id}>{c.member.name}</option>)}</optgroup> : null}
			</select>
		</label> : null}
	</>;
	const recipientTools = <>

			{workspace && identity ? <TeamExecutionPolicy key={identity+":"+target} sessionId={selected?.id} project={project.id} member={identity} hint={teamProviderForHarness(selected?.harness??"")??"codex"} disabled={pending} onChange={()=>update({notice:""})} override={composer.executionOverride?.member===identity?composer.executionOverride.policy:undefined} onOverride={value=>update({executionOverride:value?{member:identity,policy:value}:undefined})}/>:null}
			{workspace ? <span className="text-xs text-muted-foreground">{t("team.providerBoundary")}</span>:null}
			{workspace && dormant ? <span className="text-xs text-muted-foreground">{t("team.newWorkforceConversation")}</span>:null}
		{workspace&&dormant ? <label className="flex flex-col gap-1 text-sm">{t("team.providerChoice")}
            <select className="rounded-md border bg-background p-2" value={launchProvider} disabled={pending} onChange={e=>{setLaunchProvider(e.target.value as ""|TeamProvider);setLaunchAccount("");}}>
              <option value="">{t("team.autoSubscription")}</option><option value="codex">{t("team.providerCodex")}</option><option value="claude">{t("team.providerClaude")}</option><option value="agy">{t("team.providerAgy")}</option>
            </select></label>:null}
        {workspace&&dormant ? <label className="flex flex-col gap-1 text-sm">{t("team.accountOverride")}
			<select className="rounded-md border bg-background p-2" value={launchAccount} disabled={pending} onChange={e=>setLaunchAccount(e.target.value)}>
				<option value="">{t("team.autoSubscription")}</option>{(launchAccounts.data??[]).filter(a=>subscriptionAccount(a)&&(!launchProvider||a.provider===launchProvider)).map(a=><option key={a.id} value={a.id}>{a.provider} · {a.name||a.email||a.id}</option>)}
			</select>{!launchAccounts.isPending&&!launchAccounts.data?.some(subscriptionAccount) ? <span role="status">{t("team.subscriptionRequired")}</span>:null}
		</label>:null}
  {workspace ? <details className="text-sm">
   <summary>{t("team.providerInventory")}</summary>
   <div className="space-y-1 py-2">
    {(launchAccounts.data??[]).map(a=><p key={a.id}>{a.provider} · {a.name||a.id} · {t(subscriptionAccount(a)?"team.providerEligible":!["codex","claude","agy"].includes(a.provider)?"team.providerUnsupported":a.kind!=="subscription"?"team.providerMetered":"team.providerUnavailable")}</p>)}
    {(providerCatalog.data?.installed??[]).filter(a=>!teamProviderForHarness(a.id)).map(a=><p key={a.id}>{a.label} · {t(providerCatalog.data?.authorized?.some(x=>x.id===a.id)?"team.providerAuthorizedUnsupported":"team.providerUnsupported")}</p>)}
    {(apiRegistry.data?.providers??[]).map(p=><p key={"api:"+p.id}>{p.name} · {t(p.enabled?"team.providerMetered":"team.providerUnavailable")}</p>)}
    {providerCatalog.isError||launchAccounts.isError||apiRegistry.isError ? <p>{t("team.routeUnavailable")}</p> : null}
   </div>
  </details>:null}
  <div className="flex flex-wrap gap-2">
			{selected ? <Button size="sm" variant="quiet" type="button" onClick={() => void navigate({ to: "/projects/$projectId/sessions/$sessionId", params: { projectId: project.id, sessionId: selected.id } })}>{t("team.openRecipientChat", { name: memberName(selected) })}</Button> : null}
			{workspace && selected && snapshot?.controller === "ready" && !readiness.isError && !selected.isTerminated && !selected.hibernatedAt && !byID.get(selected.teamMemberId ?? "")?.archived ? <Button size="sm" variant="quiet" aria-expanded={routing} disabled={pending} onClick={() => { if(auto) update({target}); setRouting(!routing); }}>{t("team.routeTitle")}</Button> : null}
			<Button size="sm" variant="quiet" type="button" disabled={pending || list.isFetching || readiness.isFetching} onClick={() => void refresh()}>{t("team.chatRefresh")}</Button>
		</div>

		{workspace && selected && snapshot?.controller === "ready" && !readiness.isError && !selected.isTerminated && !selected.hibernatedAt && !byID.get(selected.teamMemberId ?? "")?.archived && routing ? <div className="max-h-64 overflow-y-auto"><ProjectTeamRouting key={target} harness={selected.harness} sessionId={target} settings={snapshot.settings} draft={draft} pending={pending} setPending={value => update({ pending: value })} refresh={refresh} /></div> : null}

		{workspace && draft.trim() && !mentionOptions.length && !draft.includes(concise) && draft.trimEnd().length + concise.length + 2 <= 4000 ? <div className="flex justify-end"><Button size="sm" variant="quiet" disabled={pending} onClick={() => update({ draft: draft.trimEnd() + "\n\n" + concise, notice: "" })}>{t("team.concisePrompt")}</Button></div> : null}
	</>;
	const messageField = <>

		<label className="text-sm"><span className={workspace ? "sr-only" : undefined}>{t("team.message")}</span><Textarea rows={workspace ? 2 : undefined} className={workspace ? "max-h-40" : undefined} placeholder={workspace ? t("team.mentionHelp") : undefined} value={draft} maxLength={4000} disabled={pending} onChange={(event) => update({ draft: event.target.value, notice: "" })} /></label>
	</>;
	const sendLabel = (selected || dormant) ? t(snapshot?.controller==="busy" ? "team.queueTo" : group ? "team.sendGroupTo" : "team.sendDirectTo", { name: selected ? memberName(selected) : dormant?.name }) : t("team.send");
	const sendButton = apiMode ? <Button type="button" disabled={pending||!apiMember||!repositoryWire||repoOptions.reviewer===apiMember||!draft.trim()||!apiProviders.length||Boolean(composer.apiProvider&&!apiProvider)||mentionOptions.length>0} onClick={()=>void sendAPI()}>{t("team.apiSend")}</Button> : collaboration
		? <Button type="button" disabled={pending || list.isLoading || list.isError || Boolean(workforce.isError)} onClick={()=>update({planDraft:draft.trim()})}>{t("team.collaborationReview")}</Button>
		: <Button type="button" aria-label={sendLabel} disabled={Boolean(blocker) || mentionOptions.length > 0} onClick={() => void send()}>{workspace && snapshot?.controller!=="busy" ? t("team.send") : sendLabel}</Button>;

	const feedLoading = list.isLoading || pages.some(page=>page.isPending) || (workspace && group && apiHistory.isPending);
 const feedError = list.isError || pages.some(page=>page.isError) || (workspace && group && apiHistory.isError);
 const chat = <>
		<div className="flex flex-wrap items-center gap-2">
			<Button type="button" size="sm" aria-pressed={!panel && group} variant={!panel && group ? "secondary" : "quiet"} disabled={pending || planning} onClick={() => switchChannel(true)}>{t("team.group")}</Button>
			<Button type="button" size="sm" aria-pressed={!panel && !group} variant={!panel && !group ? "secondary" : "quiet"} disabled={pending || planning} onClick={() => switchChannel(false)}>{t("team.direct")}</Button>
			{workspace ? <>
				<Button type="button" size="sm" aria-pressed={panel === "usage"} variant={panel === "usage" ? "secondary" : "quiet"} disabled={pending || planning} onClick={() => setPanel("usage")}>{t("team.usageTitle")}</Button>
			</> : null}
      {workspace && !panel && recent.length ? <Popover>
        <PopoverTrigger asChild><Button type="button" size="sm" variant="quiet" className="ml-auto">{t("team.activity")}</Button></PopoverTrigger>
        <PopoverContent side="bottom" align="end" className="w-96 max-w-(--radix-popover-content-available-width) max-h-(--radix-popover-content-available-height) overflow-y-auto">
   <div className="space-y-1 p-3 text-sm">{recent.map(session=>{const history=histories.get(session.id);return <div key={session.id} className="flex flex-wrap items-center gap-2"><span>{memberName(session)} · {session.harness} · {history?.controller??session.displayStatus}</span>{history ? <span className="text-muted-foreground">{t("team.activityQueue",{count:history.turns.filter(turn=>turn.state==="queued").length})}</span>:null}<Button size="sm" variant="quiet" onClick={()=>openChat(session.id)}>{t("team.openChat")}</Button></div>;})}</div>
        </PopoverContent>
      </Popover> : null}

		</div>
		{!panel && feedError ? <p role="alert" className="text-sm text-destructive">{t("team.chatLoadFailed")}</p> : null}
  {!panel && feedLoading ? <p role="status" className="text-sm text-muted-foreground">{t("team.chatLoading")}</p> : null}
		{!panel && recent.length === 0 && !feedLoading && !feedError ? <p className="text-sm text-muted-foreground">{t("team.noChats")}</p> : null}

		{workspace && panel === "usage" ? <div className="min-h-0 flex-1 overflow-y-auto pb-3"><ProjectTeamUsage project={project} sessions={sessions} apiHistory={apiHistory} providers={apiRegistry.data?.providers ?? []} /></div> : null}
		<div hidden={panel !== null} ref={feedRef} onScroll={(event) => { const el = event.currentTarget; stickToEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; setAwayFromLatest(!stickToEnd.current); }} className={workspace ? "min-h-0 flex-1 space-y-4 overflow-y-auto py-4" : "max-h-96 space-y-3 overflow-y-auto rounded-md border p-3"}>
			{[...rows.map(({ session, message }) => ({at:message.createdAt,node:<div key={session.id + ":" + message.id} className={workspace ? "min-w-0 space-y-1 break-words border-b pb-3" : "min-w-0 space-y-1 break-words"}>
				<div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
					<span className="font-medium text-foreground">{message.role === "user" ? ((message.clientMessageId?.startsWith("ao-team-group-workflow-") || message.clientMessageId?.startsWith("ao-team-group-readonly-")) ? t("team.workflowTitle") : t("team.you")) + " → @" + memberName(session) : memberName(session)}</span>
					<span>{new Date(message.createdAt).toLocaleString()}</span>
                    <span>{session.harness}</span>{message.role==="user" && message.text!==originalTeamText(message.text) ? <span>{t("team.handoffContext")}</span>:null}
					{message.role === "assistant" && histories.get(session.id)?.turns?.find(turn => turn.id === message.turnId)?.model ? <span>{histories.get(session.id)?.turns?.find(turn => turn.id === message.turnId)?.model} {histories.get(session.id)?.turns?.find(turn => turn.id === message.turnId)?.reasoningEffort}</span> : null}
					<Button size="sm" variant="quiet" type="button" onClick={() => void navigate({ to: "/projects/$projectId/sessions/$sessionId", params: { projectId: project.id, sessionId: session.id } })}>{t("team.openNamedChat", { name: memberName(session) })}</Button>
					{group && message.role === "assistant" && !message.streaming ? <Button size="sm" variant="quiet" type="button" disabled={pending || planning} onClick={() => { update({ draft: (memberName(session) + ":\n" + message.text).slice(0, 4000), target: "", forwarding:true, notice: t("team.forwardPrepared", { name: memberName(session) }) }); }}>{t("team.forward")}</Button> : null}
				</div>
				{message.role === "user" && histories.get(session.id)?.turns?.find(turn=>turn.id===message.turnId)?.state==="queued" ? <div className="flex items-center gap-2"><span className="text-xs text-muted-foreground">{t("team.queued")}</span><Button size="sm" variant="quiet" disabled={pending} onClick={()=>void cancelQueued(session.id,message.turnId!)}>{t("team.queueCancel")}</Button>{canMoveEarlier(histories.get(session.id),message.turnId!)&&!message.clientMessageId?.startsWith(GROUP+"workflow-")&&!message.clientMessageId?.startsWith(GROUP+"readonly-") ? <Button size="sm" variant="quiet" disabled={pending} onClick={()=>void moveEarlier(session.id,message.turnId!)}>{t("team.queueMoveEarlier")}</Button>:null}</div>:null}
				{workspace ? <ChatLinkProvider sessionId={session.id} onFileOpen={(path, line) => { useUiStore.getState().requestWorkspaceFileOpen(session.id, path, undefined, undefined, line); openChat(session.id); }}>
					<ChatMarkdown text={message.role === "user" ? originalTeamText(message.text) : message.text} inertImages linkPreviews={false} />
				</ChatLinkProvider> : <p className="whitespace-pre-wrap break-words text-sm">{message.role === "user" ? originalTeamText(message.text) : message.text}</p>}
			</div>})), ...apiRows.map(r=>{const result=splitRepositoryResponse(r.response??"",r.status==="completed"?r.repositoryAuditSha256:undefined);return {at:r.createdAt,node:<div key={"api:"+r.id} className="min-w-0 space-y-2 break-words border-b pb-3 text-sm">
    <p className="text-xs text-muted-foreground">{t("team.you")} → @{r.memberName} · {new Date(r.createdAt).toLocaleString()}</p><p className="whitespace-pre-wrap">{r.text.startsWith("/repo ")?r.text.slice(r.text.indexOf("\n")+1):originalTeamText(r.text)}</p>{r.text!==originalTeamText(r.text)?<span className="text-xs text-muted-foreground">{t("team.handoffContext")}</span>:null}
    <p className="text-xs text-muted-foreground">{r.memberName} · {r.providerName} · {r.model} {r.effort} · API · {r.inputTokens+r.outputTokens} {t("team.apiTokens")} · {(r.status==="completed"?r.estimatedMicros:r.reservedMicros)>0 ? "$"+((r.status==="completed"?r.estimatedMicros:r.reservedMicros)/1000000).toFixed(6)+" "+t("team.apiEstimate") : t("team.apiUnknownCost")}</p>
    <p className="whitespace-pre-wrap">{r.status==="completed"?result.text:t(r.status==="pending"?"team.apiPending":"team.apiUncertain")}</p>
    {result.audit?<details className="text-xs text-muted-foreground"><summary>{repoLabel("team.apiRepoAudit")} {result.gate??""}</summary>{result.patch?<><p className="font-medium text-foreground">{t("team.repoPatch")}</p><UnifiedDiffRows text={result.patch}/></>:null}<details className="mt-1"><summary>{t("team.repoAuditRaw")}</summary><p className="break-all">{r.id}</p><pre className="whitespace-pre-wrap break-all">{result.audit}</pre></details></details>:null}
   </div>}})].sort((a,b)=>a.at.localeCompare(b.at)).map(entry=>entry.node)}
   {rows.length === 0 && apiRows.length === 0 && workspace && !feedLoading && !feedError && recent.length > 0 ? <p className="text-sm text-muted-foreground">{t("team.chatNoMessages")}</p> : null}
		</div>
		{workspace && !panel && awayFromLatest ? <div className="flex justify-center"><Button size="sm" variant="secondary" onClick={()=>{stickToEnd.current=true;setAwayFromLatest(false);if(feedRef.current)feedRef.current.scrollTop=feedRef.current.scrollHeight;}}>{t("backgroundTasks.output.jumpToLatest")}</Button></div>:null}
		{!panel && (sessions.length > 32 || pages.some((page) => page.data?.hasMoreBefore)) ? <p className="text-sm text-muted-foreground">{t("team.recentOnly")}</p> : null}
		{workspace && group && !panel ? <div className={planning ? "max-h-80 shrink-0 overflow-y-auto" : "shrink-0"}>
   <ProjectTeamWorkflow key={project.id+":"+(planDraft??"")} project={project} sessions={recent} initialGoal={planDraft??""} inline planning={planning} onPending={value=>update({pending:value})} onClose={()=>update({planDraft:undefined})} onStarted={()=>update({planDraft:undefined,draft:"",receipt:undefined,notice:""})} />
  </div>:null}
  {!panel ? <>
  {planning ? <p className="max-h-20 shrink-0 overflow-y-auto text-sm text-muted-foreground">{draft}</p> : <>
  {workspace ? <div className="shrink-0 space-y-2 rounded-lg border p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className={apiMode?"text-xs font-medium text-warning":"text-xs font-medium text-muted-foreground"}>{t(apiMode?"team.apiActive":"team.nativeTransport")}</span>
      {group && (apiMode || apiProviders.length>0)?<Button size="sm" variant={apiMode?"secondary":"quiet"} aria-pressed={apiMode} disabled={pending} onClick={()=>update({apiMode:!apiMode,notice:"",forwarding:false})}>{t("team.apiMode")}</Button>:null}
    </div>
    {messageField}

  {mentionOptions.length ? <div className="flex flex-wrap gap-1">{mentionOptions.map((candidate) => <Button key={candidate.member.id} size="sm" variant="secondary" disabled={pending} onClick={() => { setRouting(false); update({ target: candidate.sessionId ?? "member:"+candidate.member.id, forwarding:false, draft: draft.slice(0, mention!.index).trimEnd() + " ", notice: "" }); }}>@{candidate.member.name}</Button>)}</div> : null}
		{(auto && suggested || (!apiMode && preview)) ? <span className="text-sm text-muted-foreground">{[auto&&suggested?t("team.autoSelected",{name:suggested.member.name}):"",!apiMode&&preview?[preview.model,preview.effort].filter(Boolean).join(" · "):""].filter(Boolean).join(" · ")}</span>:null}
		{!apiMode && !collaboration && ((blocker && (!workspace || draft.trim() || pending)) || mentionOptions.length) ? <p role="status" className="text-sm text-muted-foreground">{mentionOptions.length ? t("team.chooseAgent") : blocker}</p> : null}
    {!apiMode && dormant && (launchProvider || launchAccount) ? <p className="text-xs text-muted-foreground">{[launchProvider, launchAccounts.data?.find(a=>a.id===launchAccount)?.name || launchAccount].filter(Boolean).join(" · ")}</p> : null}
    {apiMode?<div className="space-y-1 text-xs">
      {apiHistory.isError||apiRegistry.isError?<p role="alert">{t("team.apiSaveFailed")}</p>:null}
      <p className="text-muted-foreground">{repoOptions.mode&&repoOptions.mode!=="chat"?repoLabel("team.apiRepoHelp"):t("team.apiSendHelp")}</p>
      <div className="flex flex-wrap gap-1">
        <select aria-label={t("team.apiProviders")} className="rounded-md border bg-background p-1" value={composer.apiProvider??""} disabled={pending} onChange={e=>update({apiProvider:e.target.value,apiModel:"",apiEffort:""})}><option value="">{t("team.apiAuto")}</option>{apiProviders.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>
        {apiProvider?<select aria-label={t("team.apiModel")} className="rounded-md border bg-background p-1" disabled={pending} value={composer.apiModel??""} onChange={e=>update({apiModel:e.target.value,apiEffort:""})}><option value="">{t("team.apiDynamicModel")}</option>{apiModels.map(m=><option key={m.id} value={m.id}>{m.id}</option>)}</select>:null}
        {apiEfforts.length?<select aria-label={t("team.apiEffort")} className="rounded-md border bg-background p-1" disabled={pending} value={composer.apiEffort??""} onChange={e=>update({apiEffort:e.target.value})}><option value="">{t("team.apiDynamicEffort")}</option>{apiEfforts.map(e=><option key={e} value={e}>{e}</option>)}</select>:null}
        <Popover>
          <PopoverTrigger asChild><Button type="button" size="sm" variant={repoOptions.mode&&repoOptions.mode!=="chat"?"secondary":"quiet"} disabled={pending}>{repoLabel("team.apiRepoAccess")} · {repoLabel(`team.apiRepo.${repoOptions.mode??"chat"}`)}</Button></PopoverTrigger>
          <PopoverContent side="top" align="end" className="w-80 max-w-[90vw] space-y-2 max-h-[60vh] overflow-y-auto">
            <label className="block text-xs">{repoLabel("team.apiRepoAccess")}<select className="block w-full rounded-md border bg-background p-1" value={repoOptions.mode??"chat"} onChange={e=>update({repo:{mode:e.target.value as RepositoryMode}})}>{(["chat","read","edit","execute"] as const).map(mode=><option key={mode} value={mode}>{repoLabel(`team.apiRepo.${mode}`)}</option>)}</select></label>
            {repoOptions.mode&&repoOptions.mode!=="chat"?<><label className="block text-xs">{repoLabel("team.apiRepoPaths")}<Textarea rows={3} value={repoOptions.paths??""} onChange={e=>update({repo:{...repoOptions,paths:e.target.value}})} /></label><p className="text-xs text-muted-foreground">{repoLabel("team.apiRepoHelp")}</p></>:null}
            {repoOptions.mode==="execute"?<>
              <label className="flex gap-2 text-xs"><input type="checkbox" checked={Boolean(repoOptions.python)} onChange={e=>update({repo:{...repoOptions,python:e.target.checked}})}/>{repoLabel("team.apiRepoPython")}</label>
              <label className="block text-xs">{repoLabel("team.apiRepoReviewer")}<select className="block w-full rounded-md border bg-background p-1" value={repoOptions.reviewer??""} onChange={e=>update({repo:{...repoOptions,reviewer:e.target.value,reviewerProvider:""}})}><option value="">{repoLabel("team.apiRepoNoReview")}</option>{candidates.filter(c=>c.member.id!==apiMember).map(c=><option key={c.member.id} value={c.member.id}>{c.member.name}</option>)}</select></label>
              {repoOptions.reviewer?<label className="block text-xs">{repoLabel("team.apiRepoReviewProvider")}<select className="block w-full rounded-md border bg-background p-1" value={repoOptions.reviewerProvider??""} onChange={e=>update({repo:{...repoOptions,reviewerProvider:e.target.value}})}><option value="">{repoLabel("team.apiRepoSameProvider")}</option>{apiProviders.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>:null}
            </>:null}
          </PopoverContent>
        </Popover>
      </div>
    </div>:null}
    <div className="flex flex-wrap items-center gap-2">
      {recipientPicker}
      {!apiMode?<Popover onOpenChange={open=>{if(!open)setRouting(false);}}>
        <PopoverTrigger asChild><Button size="sm" variant="quiet" type="button">{t("settings.advanced")}</Button></PopoverTrigger>
        <PopoverContent side="top" align="end" className="w-96 max-w-(--radix-popover-content-available-width) max-h-(--radix-popover-content-available-height) overflow-y-auto">
          <div className="space-y-2 p-3">{recipientTools}</div>
        </PopoverContent>
      </Popover>:null}

			{!apiMode && canResume ? <Button size="sm" variant="secondary" type="button" disabled={pending} onClick={() => void resume()}>{t("team.resumeRecipient", { name: selected ? memberName(selected) : "" })}</Button> : null}
		{!apiMode && workspace && group && draft.trim() && !composer.forwarding && !mention && !/@\S/.test(draft) && !collaboration ? <Button type="button" size="sm" variant="secondary" disabled={pending} onClick={()=>update({planDraft:draft.trim()})}>{t("team.planCollaboration")}</Button>:null}
      {sendButton}
    </div>
  </div> : <>
    {recipientPicker}
    {recipientTools}

			{canResume ? <Button size="sm" variant="secondary" type="button" disabled={pending} onClick={() => void resume()}>{t("team.resumeRecipient", { name: selected ? memberName(selected) : "" })}</Button> : null}
    {messageField}

		{!collaboration && ((blocker && (!workspace || draft.trim() || pending)) || mentionOptions.length) ? <p role="status" className="text-sm text-muted-foreground">{mentionOptions.length ? t("team.chooseAgent") : blocker}</p> : null}
    {sendButton}
  </>}

  </>}
		{notice ? <p role="status" data-testid="team-delivery-notice" className="text-sm">{notice}</p> : null}
		</> : null}
	</>;
	if (workspace) return <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col gap-2 px-4 py-3">{chat}</div>;
	return <><ProjectTeamWorkflow project={project} sessions={recent} /><ProjectSettingsSection title={t("team.chatTitle")}>{chat}</ProjectSettingsSection></>;
}

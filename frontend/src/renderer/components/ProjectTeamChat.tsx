import { useEffect, useRef, useState } from "react";
import { useUiStore } from "../stores/ui-store";
import { ChatLinkProvider, ChatMarkdown } from "./chat/ChatMarkdown";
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
import { ProjectTeamWorkflow } from "./ProjectTeamWorkflow";

type Project = components["schemas"]["Project"];
type Snapshot = components["schemas"]["ConversationSnapshotResponse"];
type Session = components["schemas"]["ControllersSessionView"];
type Message = components["schemas"]["ConversationMessageResponse"];
const GROUP = "ao-team-group-";
const DIRECT = "ao-team-dm-";

type Composer = {
	group: boolean;
	target: string;
	draft: string;
	pending: boolean;
	notice: string;
	receipt?: { target: string; text: string; group: boolean; id: string };
};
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
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const [routing, setRouting] = useState(false);
	const [panel, setPanel] = useState<"workflow" | "usage" | null>(null);
	const feedRef = useRef<HTMLDivElement>(null);
	const stickToEnd = useRef(true);
	const composer = useTeamChatComposers((state) => state.projects.get(project.id) ?? initialComposer);
	const { group, target, draft, pending, notice } = composer;
	const concise = t("team.conciseInstruction");
	const update = (patch: Partial<Composer>) => useTeamChatComposers.setState((state) => {
		const projects = new Map(state.projects);
		projects.set(project.id, { ...(projects.get(project.id) ?? initialComposer), ...patch });
		return { projects };
	});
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
	const sessions = (list.data ?? []).filter((session) => session.teamMemberId && byID.has(session.teamMemberId) && session.harness === "codex" && session.mode === "chat").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
	const recent = sessions.slice(0, 32);
	const visible = panel ? [] : group ? recent : recent.filter((session) => session.id === target);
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
		const feed = feedRef.current;
		if (feed && stickToEnd.current) feed.scrollTop = feed.scrollHeight;
	}, [rows.length, group, target, panel, routing, rows.at(-1)?.message.text]);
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
	const blocker = pending ? t("team.chatSending")
		: !target ? t("team.chatChooseRecipient")
		: list.isError ? apiErrorMessage(list.error, t("team.chatLoadFailed"))
		: !selected ? t("team.chatRecipientUnavailable")
		: byID.get(selected.teamMemberId ?? "")?.archived ? t("team.chatArchived")
		: selected.isTerminated ? t("team.chatTerminated")
		: selected.hibernatedAt ? t("team.chatHibernated")
		: selected.provisionState === "failed" || selected.provisionState === "provisioning" ? t("team.chatProvision", { state: selected.provisionState })
		: readiness.isError ? apiErrorMessage(readiness.error, t("team.chatLoadFailed"))
		: !snapshot || snapshot.sessionId !== target ? t("team.chatChecking")
		: snapshot.controller !== "ready" ? t(snapshot.controller === "stopped" ? "team.chatStopped" : "team.chatController", { state: snapshot.controller })
		: snapshot.settings.approvalMode !== "accept-edits" ? t("team.chatApproval", { mode: snapshot.settings.approvalMode ?? "default" })
		: snapshot.settings.fastMode ? t("team.chatFast")
		: snapshot.settings.planMode ? t("team.chatPlan")
		: !draft.trim() ? t("team.chatEmpty")
		: "";
	const choose = (id: string) => { setRouting(false); stickToEnd.current = true; update({ target: id, notice: "" }); };
	const refresh = async () => {
		await Promise.all([list.refetch(), ...(selected ? [readiness.refetch(), queryClient.invalidateQueries({ queryKey: historyQuery(selected.id).queryKey })] : [])]);
	};
	const canResume = Boolean(selected && !list.isError && !readiness.isError && snapshot?.sessionId === target && snapshot.controller === "stopped" && !selected.isTerminated && !selected.hibernatedAt && !byID.get(selected.teamMemberId ?? "")?.archived && selected.provisionState !== "failed" && selected.provisionState !== "provisioning" && snapshot.settings.approvalMode === "accept-edits" && !snapshot.settings.fastMode && !snapshot.settings.planMode);
	const resume = async () => {
		const current = useTeamChatComposers.getState().projects.get(project.id);
		if (!canResume || pending || !current || current.pending || current.target !== target) return;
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
	const openChat = (sessionId: string) => void navigate({ to: "/projects/$projectId/sessions/$sessionId", params: { projectId: project.id, sessionId } });
	const mention = group ? draft.match(/(?:^|\s)@([^@\n]*)$/) : null;
	const mentionOptions = mention ? recent.filter((session) => memberName(session).toLowerCase().startsWith(mention[1].toLowerCase())) : [];
	const send = async () => {
		const current = useTeamChatComposers.getState().projects.get(project.id);
		if (blocker || mentionOptions.length || !current || current.pending || current.target !== target || current.draft !== draft || current.group !== group) return;
		const text = draft.trim();
		const prev = current.receipt;
		const id = prev?.target === target && prev.text === text && prev.group === group ? prev.id : (group ? GROUP : DIRECT) + crypto.randomUUID();
		update({ receipt: { target, text, group, id }, pending: true, notice: "" });
		try {
			const { data, error } = await apiClient.POST("/api/v1/sessions/{sessionId}/conversation/messages", { params: { path: { sessionId: target } }, body: { text, clientMessageId: id } });
			if (error || !data) throw new Error(apiErrorMessage(error, t("team.chatSendFailed")));
			update({ draft: "", receipt: undefined, notice: t("team.chatSent") });
		} catch (error) {
			update({ notice: t("team.chatDeliveryError", { detail: apiErrorMessage(error, t("team.chatSendFailed")) }) });
		} finally {
			try { await refresh(); } finally { update({ pending: false }); }
		}
	};
	const chat = <>
		<div className="flex flex-wrap items-center gap-2">
			<Button type="button" size="sm" aria-pressed={!panel && group} variant={!panel && group ? "secondary" : "quiet"} disabled={pending} onClick={() => { setPanel(null); if (!group) { stickToEnd.current = true; update({ group: true, notice: "" }); } }}>{t("team.group")}</Button>
			<Button type="button" size="sm" aria-pressed={!panel && !group} variant={!panel && !group ? "secondary" : "quiet"} disabled={pending} onClick={() => { setPanel(null); if (group) { stickToEnd.current = true; update({ group: false, notice: "" }); } }}>{t("team.direct")}</Button>
			{workspace ? <>
				<Button type="button" size="sm" aria-pressed={panel === "workflow"} variant={panel === "workflow" ? "secondary" : "quiet"} disabled={pending} onClick={() => setPanel("workflow")}>{t("team.workflowTitle")}</Button>
				<Button type="button" size="sm" aria-pressed={panel === "usage"} variant={panel === "usage" ? "secondary" : "quiet"} disabled={pending} onClick={() => setPanel("usage")}>{t("team.usageTitle")}</Button>
			</> : null}
		</div>
		{list.isError || pages.some((page) => page.isError) ? <p role="alert" className="text-sm text-destructive">{t("team.chatLoadFailed")}</p> : null}
		{list.isLoading ? <p className="text-sm text-muted-foreground">{t("team.chatLoading")}</p> : null}
		{recent.length === 0 && !list.isLoading ? <p className="text-sm text-muted-foreground">{t("team.noChats")}</p> : null}

		{workspace ? <div hidden={panel !== "workflow"} className={panel === "workflow" ? "min-h-0 flex-1 overflow-y-auto pb-3" : ""}><ProjectTeamWorkflow project={project} sessions={recent} /></div> : null}
		{workspace && panel === "usage" ? <div className="min-h-0 flex-1 overflow-y-auto pb-3"><ProjectTeamUsage project={project} sessions={sessions} /></div> : null}
		<div hidden={panel !== null} ref={feedRef} onScroll={(event) => { const el = event.currentTarget; stickToEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }} className={workspace ? "min-h-0 flex-1 space-y-4 overflow-y-auto py-4" : "max-h-96 space-y-3 overflow-y-auto rounded-md border p-3"}>
			{rows.map(({ session, message }) => <div key={session.id + ":" + message.id} className="min-w-0 space-y-1 break-words">
				<div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
					<span className="font-medium">{message.role === "user" ? ((message.clientMessageId?.startsWith("ao-team-group-workflow-") || message.clientMessageId?.startsWith("ao-team-group-readonly-")) ? t("team.workflowTitle") : t("team.you")) + " → @" + memberName(session) : memberName(session)}</span>
					<span>{new Date(message.createdAt).toLocaleString()}</span>
					{message.role === "assistant" && histories.get(session.id)?.turns?.find(turn => turn.id === message.turnId)?.model ? <span>{histories.get(session.id)?.turns?.find(turn => turn.id === message.turnId)?.model} {histories.get(session.id)?.turns?.find(turn => turn.id === message.turnId)?.reasoningEffort}</span> : null}
					<Button size="sm" variant="quiet" type="button" onClick={() => void navigate({ to: "/projects/$projectId/sessions/$sessionId", params: { projectId: project.id, sessionId: session.id } })}>{t("team.openNamedChat", { name: memberName(session) })}</Button>
					{group && message.role === "assistant" && !message.streaming ? <Button size="sm" variant="quiet" type="button" disabled={pending} onClick={() => { update({ draft: (memberName(session) + ":\n" + message.text).slice(0, 4000), target: "", notice: t("team.forwardPrepared", { name: memberName(session) }) }); }}>{t("team.forward")}</Button> : null}
				</div>
				{workspace ? <ChatLinkProvider sessionId={session.id} onFileOpen={(path, line) => { useUiStore.getState().requestWorkspaceFileOpen(session.id, path, undefined, undefined, line); openChat(session.id); }}>
					<ChatMarkdown text={message.text} inertImages linkPreviews={false} />
				</ChatLinkProvider> : <p className="whitespace-pre-wrap break-words text-sm">{message.text}</p>}
			</div>)}
			{rows.length === 0 && workspace ? <p className="text-sm text-muted-foreground">{t("team.chatNoMessages")}</p> : null}
		</div>
		{!panel && (sessions.length > 32 || pages.some((page) => page.data?.hasMoreBefore)) ? <p className="text-sm text-muted-foreground">{t("team.recentOnly")}</p> : null}
		{!panel ? <>
		{!panel && recent.length > 0 ? <label className="flex flex-col gap-1 text-sm">{t(group ? "team.mention" : "team.recipient")}
			<select className="min-w-0 rounded-md border bg-background p-2" disabled={pending} value={target} onChange={(event) => choose(event.target.value)}>
				<option value="">{t("team.chooseAgent")}</option>
				{recent.map((session) => <option key={session.id} value={session.id}>{group ? "@" : ""}{memberName(session)} · {recent.filter(s => s.teamMemberId === session.teamMemberId).length > 1 ? session.id + " · " : ""}{session.id === target && snapshot ? snapshot.controller : session.displayStatus}</option>)}
			</select>
		</label> : null}
		<div className="flex flex-wrap gap-2">
			{selected ? <Button size="sm" variant="quiet" type="button" onClick={() => void navigate({ to: "/projects/$projectId/sessions/$sessionId", params: { projectId: project.id, sessionId: selected.id } })}>{t("team.openRecipientChat", { name: memberName(selected) })}</Button> : null}
			{canResume ? <Button size="sm" variant="secondary" type="button" disabled={pending} onClick={() => void resume()}>{t("team.resumeRecipient", { name: selected ? memberName(selected) : "" })}</Button> : null}
			{workspace && selected && snapshot?.controller === "ready" && !readiness.isError && !selected.isTerminated && !selected.hibernatedAt && !byID.get(selected.teamMemberId ?? "")?.archived ? <Button size="sm" variant="quiet" aria-expanded={routing} disabled={pending} onClick={() => setRouting(!routing)}>{t("team.routeTitle")}</Button> : null}
			<Button size="sm" variant="quiet" type="button" disabled={pending || list.isFetching || readiness.isFetching} onClick={() => void refresh()}>{t("team.chatRefresh")}</Button>
		</div>
		<label className="text-sm">{t("team.message")}<Textarea placeholder={workspace ? t("team.mentionHelp") : undefined} value={draft} maxLength={4000} disabled={pending} onChange={(event) => update({ draft: event.target.value, notice: "" })} /></label>
		{workspace && draft.trim() && !mentionOptions.length && !draft.includes(concise) && draft.trimEnd().length + concise.length + 2 <= 4000 ? <div className="flex justify-end"><Button size="sm" variant="quiet" disabled={pending} onClick={() => update({ draft: draft.trimEnd() + "\n\n" + concise, notice: "" })}>{t("team.concisePrompt")}</Button></div> : null}
		{mentionOptions.length ? <div className="flex flex-wrap gap-1">{mentionOptions.map((session) => <Button key={session.id} size="sm" variant="secondary" disabled={pending} onClick={() => { setRouting(false); update({ target: session.id, draft: draft.slice(0, mention!.index).trimEnd() + " ", notice: "" }); }}>@{memberName(session)}</Button>)}</div> : null}
		{workspace && selected && snapshot?.controller === "ready" && !readiness.isError && !selected.isTerminated && !selected.hibernatedAt && !byID.get(selected.teamMemberId ?? "")?.archived && routing ? <div className="max-h-64 overflow-y-auto"><ProjectTeamRouting key={target} sessionId={target} settings={snapshot.settings} draft={draft} pending={pending} setPending={value => update({ pending: value })} refresh={refresh} /></div> : null}
		{blocker || mentionOptions.length ? <p role="status" className="text-sm text-muted-foreground">{mentionOptions.length ? t("team.chooseAgent") : blocker}</p> : null}
		<Button type="button" disabled={Boolean(blocker) || mentionOptions.length > 0} onClick={() => void send()}>{selected ? t(group ? "team.sendGroupTo" : "team.sendDirectTo", { name: memberName(selected) }) : t("team.send")}</Button>
		{notice ? <p role="status" className="text-sm">{notice}</p> : null}
		</> : null}
	</>;
	if (workspace) return <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col gap-2 px-4 py-3">{chat}</div>;
	return <><ProjectTeamWorkflow project={project} sessions={recent} /><ProjectSettingsSection title={t("team.chatTitle")}>{chat}</ProjectSettingsSection></>;
}

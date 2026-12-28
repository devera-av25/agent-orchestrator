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

export function ProjectTeamChat({ project }: { project: Project }) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const composer = useTeamChatComposers((state) => state.projects.get(project.id) ?? initialComposer);
	const { group, target, draft, pending, notice } = composer;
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
	const visible = group ? recent : recent.filter((session) => session.id === target);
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
	const selected = recent.find((session) => session.id === target);
	const readiness = useQuery({
		queryKey: ["team-chat-readiness", project.id, target],
		enabled: Boolean(selected),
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
		: snapshot.controller !== "ready" ? t("team.chatController", { state: snapshot.controller })
		: snapshot.settings.approvalMode !== "accept-edits" ? t("team.chatApproval", { mode: snapshot.settings.approvalMode ?? "default" })
		: snapshot.settings.fastMode ? t("team.chatFast")
		: snapshot.settings.planMode ? t("team.chatPlan")
		: !draft.trim() ? t("team.chatEmpty")
		: "";
	const choose = (id: string) => update({ target: id, notice: "" });
	const refresh = async () => {
		await Promise.all([list.refetch(), ...(selected ? [readiness.refetch(), queryClient.invalidateQueries({ queryKey: historyQuery(selected.id).queryKey })] : [])]);
	};
	const send = async () => {
		const current = useTeamChatComposers.getState().projects.get(project.id);
		if (blocker || !current || current.pending || current.target !== target || current.draft !== draft || current.group !== group) return;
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
	return <>
	<ProjectTeamWorkflow project={project} sessions={recent} />
	<ProjectSettingsSection title={t("team.chatTitle")}>
		<div className="flex flex-wrap gap-2">
			<Button type="button" size="sm" variant={group ? "secondary" : "quiet"} disabled={pending} onClick={() => { if (!group) update({ group: true, notice: "" }); }}>{t("team.group")}</Button>
			<Button type="button" size="sm" variant={!group ? "secondary" : "quiet"} disabled={pending} onClick={() => { if (group) update({ group: false, notice: "" }); }}>{t("team.direct")}</Button>
		</div>
		<p className="text-sm text-muted-foreground">{t(group ? "team.groupHelp" : "team.directHelp")}</p>
		{list.isError || pages.some((page) => page.isError) ? <p role="alert" className="text-sm text-destructive">{t("team.chatLoadFailed")}</p> : null}
		{list.isLoading ? <p className="text-sm text-muted-foreground">{t("team.chatLoading")}</p> : null}
		{recent.length === 0 && !list.isLoading ? <p className="text-sm text-muted-foreground">{t("team.noChats")}</p> : null}
		{recent.length > 0 ? <label className="flex flex-col gap-1 text-sm">{t(group ? "team.mention" : "team.recipient")}
			<select className="rounded-md border bg-background p-2" disabled={pending} value={target} onChange={(event) => choose(event.target.value)}>
				<option value="">{t("team.chooseAgent")}</option>
				{recent.map((session) => <option key={session.id} value={session.id}>{group ? "@" : ""}{memberName(session)} · {session.displayName || session.id} · {session.displayStatus}</option>)}
			</select>
		</label> : null}
		{rows.length > 0 ? <div className="max-h-96 space-y-3 overflow-y-auto rounded-md border p-3">
			{rows.map(({ session, message }) => <div key={session.id + ":" + message.id} className="space-y-1">
				<div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
					<span className="font-medium">{message.role === "user" ? ((message.clientMessageId?.startsWith("ao-team-group-workflow-") || message.clientMessageId?.startsWith("ao-team-group-readonly-")) ? t("team.workflowTitle") : t("team.you")) + " → @" + memberName(session) : memberName(session)}</span>
					<span>{new Date(message.createdAt).toLocaleString()}</span>
					<Button size="sm" variant="quiet" type="button" onClick={() => void navigate({ to: "/projects/$projectId/sessions/$sessionId", params: { projectId: project.id, sessionId: session.id } })}>{t("team.openNamedChat", { name: memberName(session) })}</Button>
					{group && message.role === "assistant" && !message.streaming ? <Button size="sm" variant="quiet" type="button" disabled={pending} onClick={() => { update({ draft: (memberName(session) + ":\n" + message.text).slice(0, 4000), target: "", notice: t("team.forwardPrepared", { name: memberName(session) }) }); }}>{t("team.forward")}</Button> : null}
				</div>
				<p className="whitespace-pre-wrap break-words text-sm">{message.text}</p>
			</div>)}
		</div> : null}
		{sessions.length > 32 || pages.some((page) => page.data?.hasMoreBefore) ? <p className="text-sm text-muted-foreground">{t("team.recentOnly")}</p> : null}
		<div className="flex flex-wrap gap-2">
			{selected ? <Button size="sm" variant="quiet" type="button" onClick={() => void navigate({ to: "/projects/$projectId/sessions/$sessionId", params: { projectId: project.id, sessionId: selected.id } })}>{t("team.openRecipientChat", { name: memberName(selected) })}</Button> : null}
			<Button size="sm" variant="quiet" type="button" disabled={pending || list.isFetching || readiness.isFetching} onClick={() => void refresh()}>{t("team.chatRefresh")}</Button>
		</div>
		<label className="text-sm">{t("team.message")}<Textarea value={draft} maxLength={4000} disabled={pending} onChange={(event) => update({ draft: event.target.value, notice: "" })} /></label>
		{blocker ? <p role="status" className="text-sm text-muted-foreground">{blocker}</p> : null}
		<Button type="button" disabled={Boolean(blocker)} onClick={() => void send()}>{selected ? t(group ? "team.sendGroupTo" : "team.sendDirectTo", { name: memberName(selected) }) : t("team.send")}</Button>
		{notice ? <p role="status" className="text-sm">{notice}</p> : null}
	</ProjectSettingsSection>
	</>;
}

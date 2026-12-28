import { useRef, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ProjectSettingsSection } from "@aoagents/product-ui";
import type { components } from "../../api/schema";
import { apiClient } from "../lib/api-client";
import { Button } from "./ui/button";
import { Textarea } from "./ui/textarea";
import { ProjectTeamWorkflow } from "./ProjectTeamWorkflow";

type Project = components["schemas"]["Project"];
type Snapshot = components["schemas"]["ConversationSnapshotResponse"];
type Session = components["schemas"]["ControllersSessionView"];
type Message = components["schemas"]["ConversationMessageResponse"];
const GROUP = "ao-team-group-";
const DIRECT = "ao-team-dm-";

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
	const [group, setGroup] = useState(true);
	const [target, setTarget] = useState("");
	const [draft, setDraft] = useState("");
	const [pending, setPending] = useState(false);
	const [notice, setNotice] = useState("");
	const receipt = useRef<{ target: string; text: string; group: boolean; id: string } | undefined>(undefined);
	const members = project.config?.teamMembers ?? [];
	const byID = new Map(members.map((member) => [member.id, member]));
	const list = useQuery({
		queryKey: ["team-chat-sessions", project.id],
		queryFn: async () => {
			const { data, error } = await apiClient.GET("/api/v1/sessions", { params: { query: { project: project.id, kind: "worker" } } });
			if (error || !data) throw new Error(t("team.chatLoadFailed"));
			return data.sessions;
		},
		refetchInterval: 5000,
	});
	const sessions = (list.data ?? []).filter((session) => session.teamMemberId && byID.has(session.teamMemberId) && session.harness === "codex" && session.mode === "chat").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
	const recent = sessions.slice(0, 32);
	const visible = group ? recent : recent.filter((session) => session.id === target);
	const pages = useQueries({ queries: visible.map((session) => ({
		queryKey: ["team-chat-page", session.id],
		queryFn: async () => {
			const { data, error } = await apiClient.GET("/api/v1/sessions/{sessionId}/conversation", { params: { path: { sessionId: session.id }, query: { limit: 100, outputLimit: 64 } } });
			if (error || !data) throw new Error(t("team.chatLoadFailed"));
			return data;
		},
		refetchInterval: 5000,
	})) });
	const rows = visible.flatMap((session, index) => {
		const snapshot = pages[index]?.data;
		return snapshot ? teamChatMessages(snapshot, group).map((message) => ({ session, message })) : [];
	}).sort((a, b) => a.message.createdAt.localeCompare(b.message.createdAt) || a.session.id.localeCompare(b.session.id) || a.message.sequence - b.message.sequence);
	const selected = recent.find((session) => session.id === target);
	const snapshot = pages[visible.findIndex((session) => session.id === target)]?.data;
	const memberName = (session: Session) => byID.get(session.teamMemberId ?? "")?.name ?? "";
	const canSend = Boolean(selected && !selected.isTerminated && !selected.hibernatedAt && !byID.get(selected.teamMemberId ?? "")?.archived && snapshot?.controller === "ready" && snapshot.settings.approvalMode === "accept-edits" && !snapshot.settings.fastMode && !snapshot.settings.planMode);
	const clearReceipt = () => { receipt.current = undefined; setNotice(""); };
	const choose = (id: string) => { setTarget(id); clearReceipt(); };
	const send = async () => {
		if (!canSend || !draft.trim() || pending) return;
		const text = draft.trim();
		const prev = receipt.current;
		const id = prev?.target === target && prev.text === text && prev.group === group ? prev.id : (group ? GROUP : DIRECT) + crypto.randomUUID();
		receipt.current = { target, text, group, id };
		setPending(true);
		setNotice("");
		try {
			const { data, error } = await apiClient.POST("/api/v1/sessions/{sessionId}/conversation/messages", { params: { path: { sessionId: target } }, body: { text, clientMessageId: id } });
			if (error || !data) throw new Error(t("team.chatSendFailed"));
			setDraft("");
			receipt.current = undefined;
			setNotice(t("team.chatSent"));
			await Promise.all(pages.map((page) => page.refetch()));
		} catch {
			setNotice(t("team.chatSendFailed"));
		} finally { setPending(false); }
	};
	return <>
	<ProjectTeamWorkflow project={project} sessions={recent} />
	<ProjectSettingsSection title={t("team.chatTitle")}>
		<div className="flex flex-wrap gap-2">
			<Button type="button" size="sm" variant={group ? "secondary" : "quiet"} disabled={pending} onClick={() => { if (!group) { setGroup(true); clearReceipt(); } }}>{t("team.group")}</Button>
			<Button type="button" size="sm" variant={!group ? "secondary" : "quiet"} disabled={pending} onClick={() => { if (group) { setGroup(false); clearReceipt(); } }}>{t("team.direct")}</Button>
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
					<Button size="sm" variant="quiet" type="button" onClick={() => void navigate({ to: "/projects/$projectId/sessions/$sessionId", params: { projectId: project.id, sessionId: session.id } })}>{t("team.openChat")}</Button>
					{group && message.role === "assistant" && !message.streaming ? <Button size="sm" variant="quiet" type="button" disabled={pending} onClick={() => { setDraft((memberName(session) + ":\n" + message.text).slice(0, 4000)); choose(""); }}>{t("team.forward")}</Button> : null}
				</div>
				<p className="whitespace-pre-wrap break-words text-sm">{message.text}</p>
			</div>)}
		</div> : null}
		{sessions.length > 32 || pages.some((page) => page.data?.hasMoreBefore) ? <p className="text-sm text-muted-foreground">{t("team.recentOnly")}</p> : null}
		{selected ? <Button size="sm" variant="quiet" type="button" onClick={() => void navigate({ to: "/projects/$projectId/sessions/$sessionId", params: { projectId: project.id, sessionId: selected.id } })}>{t("team.openChat")}</Button> : null}
		<label className="text-sm">{t("team.message")}<Textarea value={draft} maxLength={4000} disabled={pending} onChange={(event) => { setDraft(event.target.value); clearReceipt(); }} /></label>
		{selected && !canSend ? <p className="text-sm text-muted-foreground">{t("team.chatNotReady")}</p> : null}
		<Button type="button" disabled={!canSend || pending || !draft.trim()} onClick={() => void send()}>{t("team.send")}</Button>
		{notice ? <p role="status" className="text-sm">{notice}</p> : null}
	</ProjectSettingsSection>
	</>;
}

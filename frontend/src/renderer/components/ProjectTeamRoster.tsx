import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ProjectSettingsSection } from "@aoagents/product-ui";
import type { components } from "../../api/schema";
import { apiClient } from "../lib/api-client";
import { apiErrorException } from "../lib/api-error-exception";
import { publishCreatedSession } from "../lib/created-session";
import { workspaceQueryKeyForHost } from "../hooks/useWorkspaceQuery";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { AgentModelField } from "./settings/ProjectAgentRoleControls";
import { Textarea } from "./ui/textarea";

type Project = components["schemas"]["Project"];
type TeamMember = NonNullable<NonNullable<Project["config"]>["teamMembers"]>[number];

export function ProjectTeamRoster({ project, onSaved }: { project: Project; onSaved: () => void }) {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const [draft, setDraft] = useState<TeamMember>();
	const [brief, setBrief] = useState("");
	const [pending, setPending] = useState(false);
	const [modelValid, setModelValid] = useState(true);
	const [error, setError] = useState("");
	const [requestId, setRequestId] = useState<string>();
	const members = project.config?.teamMembers ?? [];
	const saved = members.find((member) => member.id === draft?.id);
	const dirty = draft && JSON.stringify(draft) !== JSON.stringify(saved);
	const edit = (member: TeamMember) => { setDraft({ ...member }); setModelValid(true); setBrief(""); setRequestId(undefined); setError(""); };
	const update = (field: "name" | "role" | "model" | "effort" | "instructions", value: string) => {
		setDraft((current) => current && { ...current, [field]: value });
	};
	const save = async (member: TeamMember) => {
		setPending(true);
		setError("");
		try {
			const roster = members.some((item) => item.id === member.id) ? members.map((item) => item.id === member.id ? member : item) : [...members, member];
			const { data, error: failure } = await apiClient.PUT("/api/v1/projects/{id}/config", {
				params: { path: { id: project.id } },
				body: { baseRevision: project.configRevision, config: { ...project.config, teamMembers: roster } },
			});
			if (failure) throw apiErrorException(failure);
			if (!data?.project) throw new Error(t("team.saveFailed"));
			const updated = data.project.config?.teamMembers?.find((item) => item.id === member.id);
			setDraft(updated);
			queryClient.setQueryData(["project", project.id], data.project);
			onSaved();
		} catch (failure) {
			setError(failure instanceof Error ? failure.message : t("team.saveFailed"));
			onSaved();
		} finally { setPending(false); }
	};
	const launch = async () => {
		if (!saved || saved.archived || dirty || !brief.trim()) return;
		const id = requestId ?? crypto.randomUUID();
		setRequestId(id);
		setPending(true);
		setError("");
		try {
			const { data, error: failure } = await apiClient.POST("/api/v1/orchestrators/delegate", {
				body: { projectId: project.id, brief, teamMemberId: saved.id, clientRequestId: id, agent: "codex", mode: "chat", approvalMode: "accept-edits" },
			});
			if (failure) throw apiErrorException(failure);
			if (!data?.workerId) throw new Error(t("newTask.noSession"));
			await publishCreatedSession(queryClient, data.workerId, undefined, data.session);
			void queryClient.invalidateQueries({ queryKey: workspaceQueryKeyForHost() });
			setBrief("");
			setRequestId(undefined);
			void navigate({ to: "/projects/$projectId/sessions/$sessionId", params: { projectId: project.id, sessionId: data.workerId } });
		} catch (failure) {
			setError(failure instanceof Error ? failure.message : t("newTask.unableToStart"));
		} finally { setPending(false); }
	};
	return <ProjectSettingsSection title={t("team.title")}>
		<p className="text-sm text-muted-foreground">{t("team.description")}</p>
		<div className="flex flex-wrap gap-1">
			{members.map((member) => <Button key={member.id} size="sm" type="button" variant={draft?.id === member.id ? "secondary" : "quiet"} disabled={pending} onClick={() => edit(member)}>{member.name}{member.archived ? " · " + t("team.archived") : ""}</Button>)}
			<Button size="sm" type="button" variant="secondary" disabled={pending || members.length >= 32} onClick={() => edit({ id: crypto.randomUUID(), name: "", role: "" })}>{t("team.add")}</Button>
		</div>
		{draft ? <div className="flex flex-col gap-2">
			<label className="text-sm">{t("team.name")}<Input maxLength={64} value={draft.name} disabled={pending} onChange={(event) => update("name", event.target.value)} /></label>
			<label className="text-sm">{t("team.role")}<Input maxLength={128} value={draft.role} disabled={pending} onChange={(event) => update("role", event.target.value)} /></label>
			<div className="flex flex-col gap-1">
				<span className="text-sm">{t("newTask.model")} · {t("settings.models.effort")}</span>
				{!pending ? <AgentModelField role="default" agentId="codex" projectId={project.id} model={draft.model ?? ""} savedModel={saved?.model} mode="" effort={draft.effort ?? ""} onModelChange={(value) => update("model", value)} onModeChange={() => {}} onEffortChange={(value) => update("effort", value)} onValidityChange={setModelValid} pinCatalogDefaults /> : null}
				<Button size="sm" variant="quiet" type="button" disabled={pending} onClick={() => setDraft((current) => current && { ...current, model: "", effort: "" })}>{t("team.useDefaults")}</Button>
			</div>
			<label className="text-sm">{t("settings.project.instructions")}<Textarea maxLength={8192} value={draft.instructions ?? ""} disabled={pending} onChange={(event) => update("instructions", event.target.value)} /></label>
			<div className="flex flex-wrap gap-2">
				<Button type="button" disabled={pending || !modelValid || !dirty || !draft.name.trim() || !draft.role.trim()} onClick={() => void save({ ...draft, name: draft.name.trim(), role: draft.role.trim(), model: draft.model?.trim(), effort: draft.effort?.trim() })}>{t("team.save")}</Button>
				{saved ? <Button type="button" variant="secondary" disabled={pending || Boolean(dirty)} onClick={() => void save({ ...saved, archived: !saved.archived })}>{t(saved.archived ? "team.restore" : "team.archive")}</Button> : null}
			</div>
			{saved && !saved.archived && !dirty ? <>
				<label className="text-sm">{t("team.task")}<Textarea value={brief} disabled={pending} onChange={(event) => { setBrief(event.target.value); setRequestId(undefined); }} /></label>
				<Button type="button" disabled={pending || !brief.trim()} onClick={() => void launch()}>{t("team.launch")}</Button>
			</> : null}
		</div> : null}
		{error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
	</ProjectSettingsSection>;
}

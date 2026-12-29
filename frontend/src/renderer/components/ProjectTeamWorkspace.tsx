import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { MessagesSquare } from "@/components/app-icons";
import { apiClient, apiErrorMessage } from "../lib/api-client";
import { useUiStore } from "../stores/ui-store";
import { PageTopbar, PageTopbarTitle } from "./PageTopbar";
import { ProjectTeamChat } from "./ProjectTeamChat";
import { Button } from "./ui/button";

export function ProjectTeamWorkspace({ projectId }: { projectId: string }) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const project = useQuery({
		queryKey: ["project", projectId],
		queryFn: async () => {
			const { data, error } = await apiClient.GET("/api/v1/projects/{id}", { params: { path: { id: projectId } } });
			if (error || data?.status !== "ok" || !data.project || "resolveError" in data.project || data.project.id !== projectId) throw new Error(apiErrorMessage(error, t("team.chatLoadFailed")));
			return data.project;
		},
	});
	return <div className="flex h-full min-h-0 flex-col">
		<PageTopbar lead={<PageTopbarTitle as="h1" icon={<MessagesSquare className="size-icon-sm" aria-hidden="true" />}>{project.data?.name ? project.data.name + " · " : ""}{t("team.chatTitle")}</PageTopbarTitle>} actions={<>
			<Button variant="quiet" size="sm" onClick={() => void navigate({ to: "/projects/$projectId", params: { projectId }, search: {} })}>{t("shell.board")}</Button>
			<Button variant="quiet" size="sm" onClick={() => useUiStore.getState().openGlobalSettings("workforce")}>{t("team.workforce")}</Button>
			<Button variant="quiet" size="sm" onClick={() => useUiStore.getState().openProjectSettings(projectId, { section: "team" })}>{t("shell.projectSettings")}</Button>
		</>} />
		{project.isError ? <div className="p-4"><p role="alert">{apiErrorMessage(project.error, t("team.chatLoadFailed"))}</p><Button variant="secondary" onClick={() => void project.refetch()}>{t("team.chatRefresh")}</Button></div>
			: project.isPending ? <p className="p-4 text-sm text-muted-foreground">{t("team.chatLoading")}</p>
			: project.data.kind === "scratch" ? <p className="p-4 text-sm">{t("team.localOnly")}</p>
			: <ProjectTeamChat project={project.data} workspace />}
	</div>;
}

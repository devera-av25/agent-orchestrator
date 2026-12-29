import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { MessagesSquare } from "@/components/app-icons";
import { CLOUD_PROJECT_KIND, STANDALONE_WORKSPACE_ID, isScratchpadWorkspace, type WorkspaceSummary } from "../types/workspace";
import { SidebarMenuButton } from "./ui/sidebar";

export function supportsProjectTeam(workspace: Pick<WorkspaceSummary, "id" | "hostId" | "kind" | "standaloneAgent" | "shared">) {
	return !workspace.hostId && !workspace.shared && workspace.id !== STANDALONE_WORKSPACE_ID && workspace.kind !== CLOUD_PROJECT_KIND && workspace.kind !== "scratch" && !isScratchpadWorkspace(workspace);
}

export function ProjectTeamSidebarLink({ projectId }: { projectId: string }) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const active = useRouterState({ select: (state) => state.location.pathname === "/projects/" + encodeURIComponent(projectId) && (state.location.search as { view?: unknown } | undefined)?.view === "team" });
	return <div className="ml-7 mr-1 group-data-[collapsible=icon]:hidden">
		<SidebarMenuButton isActive={active} aria-current={active ? "page" : undefined} onClick={() => void navigate({ to: "/projects/$projectId", params: { projectId }, search: { view: "team" } })}>
			<MessagesSquare aria-hidden="true" />
			<span>{t("team.group")}</span>
		</SidebarMenuButton>
	</div>;
}

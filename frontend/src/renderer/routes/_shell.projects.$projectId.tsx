import { createFileRoute } from "@tanstack/react-router";
import { ProjectTeamWorkspace } from "../components/ProjectTeamWorkspace";
import { SessionsBoard } from "../components/SessionsBoard";

export const Route = createFileRoute("/_shell/projects/$projectId")({
	validateSearch: (search: Record<string, unknown>): { cloud?: boolean; view?: "team" } => ({
		...(typeof search.cloud === "boolean" ? { cloud: search.cloud } : {}),
		...(search.view === "team" && search.cloud !== true ? { view: "team" as const } : {}),
	}),
	component: ProjectBoardRoute,
});

function ProjectBoardRoute() {
	const { projectId } = Route.useParams();
	const { cloud, view } = Route.useSearch();
	if (view === "team") return <ProjectTeamWorkspace key={projectId} projectId={projectId} />;
	return <SessionsBoard key={JSON.stringify([projectId, cloud])} projectId={projectId} cloudScope={cloud} />;
}

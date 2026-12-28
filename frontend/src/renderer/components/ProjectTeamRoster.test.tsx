import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ProjectTeamRoster } from "./ProjectTeamRoster";
import type { components } from "../../api/schema";

const mocks = vi.hoisted(() => ({ put: vi.fn(), post: vi.fn(), navigate: vi.fn(), publish: vi.fn() }));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
	...await importOriginal<typeof import("@tanstack/react-router")>(),
	useNavigate: () => mocks.navigate,
}));
vi.mock("./settings/ProjectAgentRoleControls", () => ({ AgentModelField: () => null }));
vi.mock("../lib/api-client", () => ({ apiClient: { PUT: mocks.put, POST: mocks.post } }));
vi.mock("../lib/created-session", () => ({ publishCreatedSession: mocks.publish }));
vi.mock("../hooks/useWorkspaceQuery", () => ({ workspaceQueryKeyForHost: () => ["workspaces"] }));

describe("persistent project identities", () => {
	it("saves the same identity after a rename and launches explicitly through native Codex", async () => {
		const member = { id: "a1111111-1111-4111-8111-111111111111", name: "Engineer", role: "Build" };
		const project = { id: "project", name: "Project", configRevision: "before", config: { teamMembers: [member] } } as components["schemas"]["Project"];
		const renamed = { ...project, configRevision: "after", config: { teamMembers: [{ ...member, name: "Senior engineer" }] } };
		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		mocks.put.mockResolvedValue({ data: { project: renamed } });
		mocks.post.mockResolvedValue({ data: { workerId: "project-1" } });
		const onSaved = vi.fn();
		const view = render(<QueryClientProvider client={queryClient}><ProjectTeamRoster project={project} onSaved={onSaved} /></QueryClientProvider>);
		fireEvent.click(screen.getByRole("button", { name: "Engineer" }));
		fireEvent.change(screen.getByLabelText("Agent name"), { target: { value: "Senior engineer" } });
		expect(screen.queryByRole("button", { name: "Start Codex task" })).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Save identity" }));
		await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
		expect(mocks.put).toHaveBeenCalledWith("/api/v1/projects/{id}/config", {
			params: { path: { id: "project" } },
			body: { baseRevision: "before", config: renamed.config },
		});
		expect(mocks.post).not.toHaveBeenCalled();
		view.rerender(<QueryClientProvider client={queryClient}><ProjectTeamRoster project={renamed} onSaved={onSaved} /></QueryClientProvider>);
		fireEvent.change(screen.getByLabelText("Task brief"), { target: { value: "Inspect fixture" } });
		fireEvent.click(screen.getByRole("button", { name: "Start Codex task" }));
		await waitFor(() => expect(mocks.navigate).toHaveBeenCalledOnce());
		expect(mocks.post).toHaveBeenCalledWith("/api/v1/orchestrators/delegate", {
			body: { projectId: "project", brief: "Inspect fixture", teamMemberId: member.id, clientRequestId: expect.any(String), agent: "codex", mode: "chat", approvalMode: "accept-edits" },
		});
	});
});

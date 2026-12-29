import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectTeamChat, teamChatMessages, useTeamChatComposers } from "./ProjectTeamChat";
import type { components } from "../../api/schema";

type Snapshot = components["schemas"]["ConversationSnapshotResponse"];
const msg = (id: string, turnId: string, role: "user" | "assistant", clientMessageId?: string) => ({ id, turnId, role, clientMessageId } as Snapshot["messages"][number]);
describe("team chat projection", () => {
	it("isolates explicitly addressed group and direct turns, including incomplete older pages", () => {
		const snapshot = { messages: [
			msg("1", "a", "user", "ao-team-group-uuid"),
			msg("2", "a", "assistant"),
			msg("3", "b", "user", "ao-team-dm-uuid"),
			msg("4", "b", "assistant"),
			msg("5", "c", "assistant"),
			msg("6", "d", "user"),
			msg("7", "d", "assistant"),
		] } as Snapshot;
		expect(teamChatMessages(snapshot, true).map((m) => m.id)).toEqual(["1", "2"]);
		expect(teamChatMessages(snapshot, false).map((m) => m.id)).toEqual(["3", "4"]);
	});
});

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), navigate: vi.fn() }));
vi.mock("../lib/api-client", async (original) => ({
	...await original<typeof import("../lib/api-client")>(),
	apiClient: { GET: mocks.get, POST: mocks.post, PATCH: mocks.patch },
}));
vi.mock("@tanstack/react-router", async (original) => ({
	...await original<typeof import("@tanstack/react-router")>(),
	useNavigate: () => mocks.navigate,
}));
vi.mock("../hooks/useSettings", () => ({ useSettings: () => ({ settings: { harnessDefaults: { codex: { disabledModels: ["hidden"] } } } }) }));
vi.mock("./ProjectTeamWorkflow", () => ({ ProjectTeamWorkflow: () => null }));
vi.mock("./chat/ChatMarkdown", () => ({ ChatLinkProvider: ({ children }: { children: React.ReactNode }) => children, ChatMarkdown: ({ text }: { text: string }) => <p>{text}</p> }));

type Session = components["schemas"]["ControllersSessionView"];
const members = [
	{ id: "a", name: "AI Architect", role: "Plan" },
	{ id: "d", name: "AI Developer", role: "Build" },
	{ id: "q", name: "AI QA Engineer", role: "Review" },
];
const project = { id: "p", name: "Project", config: { teamMembers: members } } as components["schemas"]["Project"];
const sessions = members.map((member, i) => ({
	id: member.id, teamMemberId: member.id, harness: "codex", mode: "chat", displayName: member.name,
	displayStatus: "Idle", updatedAt: new Date(i * 1000).toISOString(), isTerminated: false,
})) as unknown as Session[];
const messages = [
	{ ...msg("a1", "a-turn", "user", "ao-team-group-uuid"), text: "Group request", createdAt: "2026-01-01T00:00:00Z", sequence: 1 },
	{ ...msg("a2", "a-turn", "assistant"), text: "Architect recommendation", createdAt: "2026-01-01T00:00:01Z", sequence: 2 },
	{ ...msg("a3", "a-dm", "user", "ao-team-dm-uuid"), text: "Private message", createdAt: "2026-01-01T00:00:02Z", sequence: 3 },
	{ ...msg("a4", "a-dm", "assistant"), text: "Private reply", createdAt: "2026-01-01T00:00:03Z", sequence: 4 },
];
function snapshot(id: string, changes: Partial<Snapshot> = {}): Snapshot {
	return { sessionId: id, controller: "ready", settings: { approvalMode: "accept-edits" }, messages: id === "a" ? messages : [], ...changes } as unknown as Snapshot;
}
function setup(workspace = false) {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	const mount = () => render(<QueryClientProvider client={client}><ProjectTeamChat project={project} workspace={workspace} /></QueryClientProvider>);
	const view = mount();
	return { client, view, mount };
}
function reply(route: string, options: { params: { path?: { sessionId: string }; query?: { limit?: number } } }) {
	if (route === "/api/v1/sessions") return { data: { sessions } };
	const id = options.params.path!.sessionId;
	return { data: snapshot(id) };
}
beforeEach(() => {
	useTeamChatComposers.setState({ projects: new Map() });
	mocks.get.mockReset().mockImplementation(async (route, options) => reply(route, options));
	mocks.post.mockReset().mockResolvedValue({ data: { id: "turn" } });
	mocks.navigate.mockReset();
	mocks.patch.mockReset();
});

describe("team chat recipient and delivery", () => {
	it("forwards to the chosen Developer even when the large feed fails, reorders, or the composer is reopened", async () => {
		mocks.get.mockImplementation(async (route, options) => {
			if (options.params.path?.sessionId === "d" && options.params.query?.limit === 100) return { error: { message: "Large history unavailable" } };
			return reply(route, options);
		});
		const { view, client, mount } = setup();
		await screen.findByText("Architect recommendation");
		fireEvent.click(screen.getByRole("button", { name: "Forward to agent" }));
		fireEvent.change(screen.getByLabelText("Mention agent"), { target: { value: "d" } });
		const send = () => screen.getByRole("button", { name: "Send group message to AI Developer" });
		await waitFor(() => expect(send()).toBeEnabled());
		expect(screen.getByLabelText("Message")).toHaveValue("AI Architect:\nArchitect recommendation");
		expect(screen.queryByText("Private reply")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Open recipient: AI Developer" }));
		expect(mocks.navigate).toHaveBeenCalledWith(expect.objectContaining({ params: { projectId: "p", sessionId: "d" } }));
		act(() => { client.setQueryData(["team-chat-sessions", "p"], sessions.map((s) => ({ ...s, updatedAt: s.id === "d" ? "2026-12-28T00:00:00Z" : s.updatedAt }))); });
		view.unmount();
		const reopened = mount();
		await waitFor(() => expect(send()).toBeEnabled());
		expect(screen.getByLabelText("Message")).toHaveValue("AI Architect:\nArchitect recommendation");
		fireEvent.click(send());
		await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));
		expect(mocks.post).toHaveBeenCalledWith("/api/v1/sessions/{sessionId}/conversation/messages", {
			params: { path: { sessionId: "d" } },
			body: { text: "AI Architect:\nArchitect recommendation", clientMessageId: expect.stringMatching(/^ao-team-group-/) },
		});
		await waitFor(() => expect(screen.getByLabelText("Message")).toHaveValue(""));
		reopened.unmount(); client.clear();
	});

	it("checks each recipient independently and exposes exact rejection and direct-message routing", async () => {
		mocks.get.mockImplementation(async (route, options) => {
			if (options.params.path?.sessionId === "d" && options.params.query?.limit === 1) return { data: snapshot("d", { controller: "busy" }) };
			if (options.params.path?.sessionId === "q" && options.params.query?.limit === 1) return { data: snapshot("a") };
			return reply(route, options);
		});
		const { view, client } = setup();
		await screen.findByText("Architect recommendation");
		fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Test direct message" } });
		fireEvent.change(screen.getByLabelText("Mention agent"), { target: { value: "d" } });
		await screen.findByText(/Conversation controller is busy/);
		expect(screen.getByRole("button", { name: "Send group message to AI Developer" })).toBeDisabled();
		fireEvent.change(screen.getByLabelText("Mention agent"), { target: { value: "q" } });
		await screen.findByText(/Conversation response did not match/);
		expect(screen.getByRole("button", { name: "Send group message to AI QA Engineer" })).toBeDisabled();
		expect(mocks.post).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("button", { name: "Direct messages" }));
		fireEvent.change(screen.getByLabelText("Recipient conversation"), { target: { value: "a" } });
		await screen.findByText("Private reply");
		expect(screen.queryByText("Architect recommendation")).toBeNull();
		const send = screen.getByRole("button", { name: "Send direct message to AI Architect" });
		await waitFor(() => expect(send).toBeEnabled());
		fireEvent.click(send);
		await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));
		expect(mocks.post).toHaveBeenCalledWith("/api/v1/sessions/{sessionId}/conversation/messages", {
			params: { path: { sessionId: "a" } },
			body: { text: "Test direct message", clientMessageId: expect.stringMatching(/^ao-team-dm-/) },
		});
		await waitFor(() => expect(screen.getByLabelText("Message")).toHaveValue(""));
		view.unmount(); client.clear();
	});

	it("keeps the same receipt after an unconfirmed delivery and reports the backend detail", async () => {
		mocks.post.mockResolvedValueOnce({ error: { error: { message: "Controller changed before send" } } });
		const { view, client } = setup();
		await screen.findByText("Architect recommendation");
		fireEvent.change(screen.getByLabelText("Mention agent"), { target: { value: "a" } });
		fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Retry this once" } });
		const send = screen.getByRole("button", { name: "Send group message to AI Architect" });
		await waitFor(() => expect(send).toBeEnabled());
		fireEvent.click(send);
		await screen.findByText(/Controller changed before send/);
		await waitFor(() => expect(send).toBeEnabled());
		fireEvent.click(send);
		await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2));
		expect(mocks.post.mock.calls[0]).toEqual(mocks.post.mock.calls[1]);
		await waitFor(() => expect(screen.getByLabelText("Message")).toHaveValue(""));
		view.unmount(); client.clear();
	});
});

it("resumes only the selected stopped recipient without a send and preserves its draft", async () => {
	let stopped = true;
	mocks.get.mockImplementation(async (route, options) => {
		if (options.params.path?.sessionId === "q") return { data: snapshot("q", { controller: stopped ? "stopped" : "ready" }) };
		return reply(route, options);
	});
	mocks.post.mockImplementation(async () => { stopped = false; return { data: {} }; });
	const { view, client } = setup(true);
	await screen.findByText("Architect recommendation");
	fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Review this @AI QA" } });
	fireEvent.click(await screen.findByRole("button", { name: "@AI QA Engineer" }));
	const resume = await screen.findByRole("button", { name: "Resume recipient: AI QA Engineer" });
	fireEvent.click(resume);
	await waitFor(() => expect(screen.getByRole("button", { name: "Send group message to AI QA Engineer" })).toBeEnabled());
	expect(screen.getByLabelText("Message")).toHaveValue("Review this ");
	expect(mocks.post).toHaveBeenCalledTimes(1);
	expect(mocks.post).toHaveBeenCalledWith("/api/v1/sessions/{sessionId}/resume-agent", { params: { path: { sessionId: "q" } } });
	view.unmount(); client.clear();
});

it("applies only an advertised native selection after explicit confirmation, without sending", async () => {
	let settings = { approvalMode: "accept-edits" as const, model: "native", reasoningEffort: "high" };
	const models = ["native", "hidden"].map((id) => ({ id, displayName: id, default: id === "native", efforts: ["low", "high"] }));
	mocks.get.mockImplementation(async (route, options) => {
		if (route.endsWith("/models")) return { data: { models, selected: settings } };
		if (options.params.path?.sessionId === "a") return { data: snapshot("a", { settings }) };
		return reply(route, options);
	});
	mocks.patch.mockImplementation(async (_route, options) => {
		settings = { ...settings, ...options.body };
		return { data: settings };
	});
	const { view, client } = setup(true);
	await screen.findByText("Architect recommendation");
	fireEvent.change(screen.getByLabelText("Mention agent"), { target: { value: "a" } });
	fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Identify the model" } });
	fireEvent.click(await screen.findByRole("button", { name: "Model routing" }));
	await screen.findByText("Suggested: native · low (simple task)");
	expect(screen.queryByRole("option", { name: "hidden" })).toBeNull();
	expect(mocks.patch).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "Apply settings (no model turn)" }));
	await screen.findByText("Native settings applied. No model turn sent.");
	expect(mocks.patch).toHaveBeenCalledWith("/api/v1/sessions/{sessionId}/conversation/settings", {
		params: { path: { sessionId: "a" } },
		body: { model: "native", reasoningEffort: "low", autoCompactWindow: undefined, fastMode: false, planMode: false },
	});
	expect(mocks.post).not.toHaveBeenCalled();
	await waitFor(() => expect(screen.getByText("Current: native · low")).toBeTruthy());
	expect(screen.getByLabelText("Message")).toHaveValue("Identify the model");
	view.unmount(); client.clear();
});

it("refuses routing when native settings change after the recommendation", async () => {
	const settings = { approvalMode: "accept-edits" as const, model: "native", reasoningEffort: "high" };
	let changed = false;
	mocks.get.mockImplementation(async (route, options) => {
		if (route.endsWith("/models")) return { data: { models: [{ id: "native", displayName: "native", default: true, efforts: ["low", "high"] }], selected: settings } };
		if (options.params.path?.sessionId === "a") return { data: snapshot("a", { settings: changed && options.params.query?.limit === 1 ? { ...settings, approvalMode: "auto" } : settings }) };
		return reply(route, options);
	});
	const { view, client } = setup(true);
	await screen.findByText("Architect recommendation");
	fireEvent.change(screen.getByLabelText("Mention agent"), { target: { value: "a" } });
	fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Identify the model" } });
	fireEvent.click(await screen.findByRole("button", { name: "Model routing" }));
	await screen.findByText("Suggested: native · low (simple task)");
	changed = true;
	fireEvent.click(screen.getByRole("button", { name: "Apply settings (no model turn)" }));
	await screen.findByText("Conversation or model choices changed. Refresh and review before applying again.");
	expect(mocks.patch).not.toHaveBeenCalled();
	expect(mocks.post).not.toHaveBeenCalled();
	expect(screen.getByLabelText("Message")).toHaveValue("Identify the model");
	view.unmount(); client.clear();
});

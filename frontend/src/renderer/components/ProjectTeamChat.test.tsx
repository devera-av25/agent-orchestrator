import { repositoryAuditMarker } from "../lib/api-repository";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { directAPIUsageFixture } from "../test/direct-api-usage-fixture";
import { executionPolicyFixture } from "../test/execution-policy-fixture";
import { executionRouteFixture } from "../test/execution-route-fixture";
import { TeamExecutionPolicy } from "./TeamExecutionPolicy";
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

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), navigate: vi.fn() }));
vi.mock("../lib/api-client", async (original) => ({
	...await original<typeof import("../lib/api-client")>(),
	apiClient: { GET: mocks.get, POST: (route: string, options: Parameters<typeof executionPolicyFixture>[0] | Parameters<typeof executionRouteFixture>[0]) => route==="/api/v1/settings/execution-policy" ? Promise.resolve(executionPolicyFixture(options as Parameters<typeof executionPolicyFixture>[0])) : route==="/api/v1/settings/execution-route" ? Promise.resolve(executionRouteFixture(options as Parameters<typeof executionRouteFixture>[0])) : mocks.post(route,options), PATCH: mocks.patch, PUT: mocks.put },
}));
vi.mock("@tanstack/react-router", async (original) => ({
	...await original<typeof import("@tanstack/react-router")>(),
	useNavigate: () => mocks.navigate,
}));
vi.mock("../hooks/useSettings", () => ({ useSettings: () => ({ settings: { harnessDefaults: { codex: { disabledModels: ["hidden"] } } } }) }));
vi.mock("./ProjectTeamWorkflow", () => ({ ProjectTeamWorkflow: ({planning,initialGoal,onClose}: {planning?:boolean;initialGoal?:string;onClose?:()=>void}) => planning ? <div><p>{initialGoal}</p><button onClick={onClose}>Back to message</button></div> : null }));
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
	return { sessionId: id, controller: "ready", settings: { approvalMode: "accept-edits" }, messages: id === "a" ? messages : [], turns: [], ...changes } as unknown as Snapshot;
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
	mocks.put.mockReset();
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
		fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Group draft" } });
		fireEvent.change(screen.getByLabelText("Mention agent"), { target: { value: "d" } });
		await waitFor(()=>expect(screen.getByRole("button", { name: "Queue message to AI Developer" })).toBeEnabled());
		fireEvent.change(screen.getByLabelText("Mention agent"), { target: { value: "q" } });
		await screen.findByText(/Conversation response did not match/);
		expect(screen.getByRole("button", { name: "Send group message to AI QA Engineer" })).toBeDisabled();
		expect(mocks.post).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("button", { name: "Direct messages" }));
  expect(screen.getByLabelText("Message")).toHaveValue("");
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Test direct message" } });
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
  fireEvent.click(screen.getByRole("button", { name: "Group chat" }));
  expect(screen.getByLabelText("Message")).toHaveValue("Group draft");
  expect(screen.getByLabelText("Mention agent")).toHaveValue("q");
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
  fireEvent.click(screen.getByRole("button",{name:"Direct messages"}));
  expect(screen.getByLabelText("Message")).toHaveValue("");
  fireEvent.change(screen.getByLabelText("Message"),{target:{value:"Private draft"}});
  fireEvent.click(screen.getByRole("button",{name:"Group chat"}));
  expect(screen.getByLabelText("Message")).toHaveValue("Retry this once");
  expect(screen.getByLabelText("Mention agent")).toHaveValue("a");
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
	fireEvent.click(screen.getByRole("button", { name: "Advanced" }));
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
	fireEvent.click(screen.getByRole("button", { name: "Advanced" }));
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

it("routes an unaddressed group task to the existing QA conversation, applies advertised effort and sends once", async () => {
	let settings = {approvalMode:"accept-edits" as const, model:"native", reasoningEffort:"low"};
	const account={authenticationState:"authenticated" as const,authMode:"chatgpt",planLabel:"team"};
	mocks.get.mockImplementation(async (route,options)=>{
		if(route==="/api/v1/settings/workforce")return {data:{revision:"v1",members:[]}};
		if(route.endsWith("/conversation/models"))return {data:{selected:settings,models:[{id:"native",efforts:["low","high"]}]}};
		if(options?.params?.path?.sessionId==="q")return {data:snapshot("q",{settings,account})};
		return reply(route,options);
	});
	mocks.patch.mockImplementation(async (_route,options)=>{settings={...settings,reasoningEffort:options.body.reasoningEffort};return {data:settings};});
	const {client,view}=setup(true);
	await screen.findByText("Architect recommendation");
	fireEvent.change(screen.getByLabelText("Message"),{target:{value:"Run regression tests"}});
	const send=screen.getByRole("button",{name:"Send group message to AI QA Engineer"});
	await waitFor(()=>expect(send).toBeEnabled());
	fireEvent.click(send);
	await waitFor(()=>expect(mocks.post).toHaveBeenCalledTimes(1));
	expect(mocks.patch).toHaveBeenCalledTimes(1);
	expect(mocks.post).toHaveBeenCalledWith("/api/v1/sessions/{sessionId}/conversation/messages",{params:{path:{sessionId:"q"}},body:{text:"Run regression tests",clientMessageId:expect.stringMatching(/^ao-team-group-/)}});
	await waitFor(()=>expect(screen.getByLabelText("Message")).toHaveValue(""));
	view.unmount();client.clear();
});

it.each(["codex","claude","agy"] as const)("binds a dormant global identity using %s only on Send", async (provider) => {
	const global = {id:"a0000000-0000-4000-8000-000000000006",name:"AI Database Engineer",role:"Database Engineer"};
	const settings={approvalMode:"accept-edits" as const,model:"native",reasoningEffort:"high"};
	const account={authenticationState:"unknown" as const,authMode:provider==="codex"?"chatgpt":undefined};
	mocks.get.mockImplementation(async (route,options)=>{
		if(route==="/api/v1/settings/workforce")return {data:{revision:"v1",members:[global]}};
		if(route==="/api/v1/agents")return {data:{installed:[{id:"deepseek-harness",label:"DeepSeek"}],authorized:[{id:"deepseek-harness",label:"DeepSeek"}]}};
		if(route==="/api/v1/agents/accounts")return {data:{accounts:[{id:"paid",provider:"codex",kind:"api_key",default:true,signedIn:true,loggedIn:true},{id:"sub",provider,kind:"subscription",default:false,signedIn:true,loggedIn:true}]}};
		if(route==="/api/v1/agents/accounts/sessions/{sessionId}")return {data:{[provider]:"sub"}};
		if(route==="/api/v1/projects/{id}")return {data:{status:"ok",project}};
		if(route.endsWith("/conversation/config-options"))return {data:{options:[{id:"model",type:"select",currentValue:"native",choices:[{value:"native",name:"Native"}]},{id:"thinking_level",category:"thought_level",type:"select",currentValue:"high",choices:[{value:"high",name:"High"}]}]}};
		if(route.endsWith("/conversation/models"))return {data:{selected:settings,models:[{id:"native",efforts:["low","high"]}]}};
		if(options?.params?.path?.sessionId==="new")return {data:snapshot("new",{settings,account})};
		return reply(route,options);
	});
	mocks.put.mockResolvedValue({data:{project:{...project,config:{teamMembers:[...members,global]}}}});
	mocks.post.mockImplementation(async route=>route.endsWith("/delegate")?{data:{workerId:"new"}}:{data:{id:"turn"}});
	const {client,view}=setup(true);
	await screen.findByText("Architect recommendation");
	fireEvent.change(screen.getByLabelText("Message"),{target:{value:"Fix the database index"}});
	const send=await screen.findByRole("button",{name:"Send group message to AI Database Engineer"});
	await waitFor(()=>expect(send).toBeEnabled());
	expect(mocks.put).not.toHaveBeenCalled();
	expect(mocks.post).not.toHaveBeenCalled();
	expect(screen.queryByText(/DeepSeek ·/)).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Advanced" }));
	fireEvent.click(screen.getByText("Provider availability"));
	await screen.findByText(/DeepSeek ·/);
	fireEvent.click(screen.getByRole("button", { name: "Advanced" }));
	fireEvent.click(send);
	await waitFor(()=>expect(mocks.post).toHaveBeenCalledTimes(2));
	expect(mocks.put).toHaveBeenCalledTimes(1);
	expect(mocks.post.mock.calls[0][0]).toBe("/api/v1/orchestrators/delegate");
	expect(mocks.post.mock.calls[0][1].body).toMatchObject({projectId:"p",teamMemberId:global.id,brief:"",accountId:"sub",agent:provider==="claude"?"claude-code":provider});
	expect(mocks.post.mock.calls[1][1]).toMatchObject({params:{path:{sessionId:"new"}},body:{text:"Fix the database index",clientMessageId:mocks.post.mock.calls[0][1].body.clientRequestId}});
	await waitFor(()=>expect(screen.getByLabelText("Message")).toHaveValue(""));
	view.unmount();client.clear();
});


it("queues to a busy agent and sends independently to another agent", async () => {
    mocks.get.mockImplementation(async (route,options)=>{
        if(options?.params?.path?.sessionId==="d")return {data:snapshot("d",{controller:"busy"})};
        return reply(route,options);
    });
    mocks.post.mockResolvedValueOnce({data:{state:"queued",turnId:"queued"}}).mockResolvedValueOnce({data:{state:"running",turnId:"other"}});
    const {client,view}=setup();
    await screen.findByText("Architect recommendation");
    fireEvent.change(screen.getByLabelText("Mention agent"),{target:{value:"d"}});
    fireEvent.change(screen.getByLabelText("Message"),{target:{value:"Queued question"}});
    const queue=await screen.findByRole("button",{name:"Queue message to AI Developer"});
    await waitFor(()=>expect(queue).toBeEnabled());
    fireEvent.click(queue);
    await screen.findByText(/Message queued in the native conversation/);
    fireEvent.change(screen.getByLabelText("Mention agent"),{target:{value:"a"}});
    fireEvent.change(screen.getByLabelText("Message"),{target:{value:"Independent question"}});
    const send=screen.getByRole("button",{name:"Send group message to AI Architect"});
    await waitFor(()=>expect(send).toBeEnabled());
    fireEvent.click(send);
    await waitFor(()=>expect(mocks.post).toHaveBeenCalledTimes(2));
    expect(mocks.post.mock.calls.map(c=>c[1].params.path.sessionId)).toEqual(["d","a"]);
    view.unmount();client.clear();
});

it("reorders only adjacent group queue entries and cancels by native receipt", async () => {
 const queued = [
  {...msg("m1","one","user","ao-team-group-one"),text:"Queued one",createdAt:"2026-01-01T00:00:01Z",sequence:1},
  {...msg("m2","two","user","ao-team-group-two"),text:"Queued two",createdAt:"2026-01-01T00:00:02Z",sequence:2},
  {...msg("m3","three","user","ao-team-dm-three"),text:"Private queued",createdAt:"2026-01-01T00:00:03Z",sequence:3},
 ];
 const turns = ["one","two","three"].map((id,i)=>({id,state:"queued",requestedAt:new Date(i*1000).toISOString()})) as Snapshot["turns"];
 mocks.get.mockImplementation(async (route,options)=>{
  if (options?.params?.path?.sessionId==="d") return {data:snapshot("d",{controller:"busy",messages:queued,turns})};
  return reply(route,options);
 });
 const {client,view}=setup();
 await screen.findByText("Queued two");
 expect(screen.getAllByRole("button",{name:"Move earlier"})).toHaveLength(1);
 fireEvent.click(screen.getByRole("button",{name:"Move earlier"}));
 await waitFor(()=>expect(mocks.post).toHaveBeenCalledWith("/api/v1/sessions/{sessionId}/conversation/queue/reorder",{params:{path:{sessionId:"d"}},body:{turnIds:["two","one","three"]}}));
 await waitFor(()=>expect(screen.getAllByRole("button",{name:"Cancel queued message"})[0]).toBeEnabled());
 fireEvent.click(screen.getAllByRole("button",{name:"Cancel queued message"})[0]);
 await waitFor(()=>expect(mocks.post).toHaveBeenCalledWith("/api/v1/sessions/{sessionId}/conversation/turns/{turnId}/cancel",{params:{path:{sessionId:"d",turnId:"one"}}}));
 view.unmount();client.clear();
});

it("reviews an automatic multi-agent recommendation in the same group feed without delivering any turns",async()=>{
 mocks.get.mockImplementation(async(route,options)=>route.endsWith("/workforce")?{data:{members,revision:"r"}}:reply(route,options));
 const {view,client}=setup(true);
 await screen.findByText("Architect recommendation");
 expect(screen.queryByRole("button",{name:"Team workflow"})).toBeNull();
 fireEvent.change(screen.getByLabelText("Message"),{target:{value:"Review database security and frontend React"}});
 await waitFor(()=>expect(screen.getByRole("button",{name:"Review recommended team"})).toBeEnabled());
 fireEvent.click(screen.getByRole("button",{name:"Review recommended team"}));
 expect(screen.getByText("Architect recommendation")).toBeVisible();
 expect(screen.queryByLabelText("Message")).toBeNull();
 expect(mocks.post).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole("button",{name:"Back to message"}));
 expect(screen.getByLabelText("Message")).toHaveValue("Review database security and frontend React");
 fireEvent.change(screen.getByLabelText("Mention agent"),{target:{value:"d"}});
 await waitFor(()=>expect(screen.getByRole("button",{name:"Send group message to AI Developer"})).toBeEnabled());
 expect(screen.queryByRole("button",{name:"Review recommended team"})).toBeNull();
 view.unmount();client.clear();
});

it("keeps the workspace composer compact until advanced options are requested", async () => {
 const {view,client}=setup(true);
 await screen.findByText("Architect recommendation");
 expect(screen.getByLabelText("Message")).toBeVisible();
 expect(screen.getByLabelText("Mention agent")).toHaveValue("");
 expect(screen.queryByText("Choose the agent who should receive this message.")).toBeNull();
 expect(screen.queryByText("Provider availability")).toBeNull();
 expect(screen.queryByRole("button",{name:"Refresh recipient status"})).toBeNull();
 expect(screen.queryByRole("button",{name:"Open native chat"})).toBeNull();
 fireEvent.click(screen.getByRole("button",{name:"Agent activity"}));
 expect(screen.getAllByRole("button",{name:"Open native chat"})).toHaveLength(3);
 fireEvent.click(screen.getByRole("button",{name:"Agent activity"}));
 fireEvent.change(screen.getByLabelText("Message"),{target:{value:"Draft without sending"}});
 fireEvent.click(screen.getByRole("button",{name:"Advanced"}));
 expect(screen.getByText("Provider availability")).toBeVisible();
 fireEvent.click(screen.getByRole("button",{name:"Advanced"}));
 expect(screen.queryByText("Provider availability")).toBeNull();
 expect(screen.getByLabelText("Message")).toHaveValue("Draft without sending");
 expect(mocks.post).not.toHaveBeenCalled();
 view.unmount();client.clear();
});

it("hands off an automatic read-only request to a verified alternate provider, preserving the same identity and channel", async () => {
	const scoped=sessions.map(s=>({...s,projectId:"p"}));
	const sourceSettings={approvalMode:"accept-edits" as const,model:"native",reasoningEffort:"high"};
	const destinationSettings={...sourceSettings,model:"alternate"};
	const completed=[{id:"a-turn",state:"completed"},{id:"a-dm",state:"completed"}] as Snapshot["turns"];
	const accounts=[
		{id:"source",provider:"codex",kind:"subscription",signedIn:true,loggedIn:true,limits:{windows:[{usedPercent:90}]}},
		{id:"alternate",provider:"claude",kind:"subscription",signedIn:true,loggedIn:true,limits:{windows:[{usedPercent:5}]}},
	];
	mocks.get.mockImplementation(async (route,options)=>{
		const path=options?.params?.path;
		if(route==="/api/v1/sessions") return {data:{sessions:scoped}};
		if(route==="/api/v1/settings/workforce") return {data:{revision:"v1",members:[]}};
		if(route==="/api/v1/agents") return {data:{installed:[]}};
		if(route==="/api/v1/agents/accounts") return {data:{accounts}};
		if(route==="/api/v1/agents/accounts/sessions/{sessionId}") return {data:path.sessionId==="new"?{claude:"alternate"}:{codex:"source"}};
		if(route==="/api/v1/agents/{agent}/models") return {data:{models:[{id:path.agent==="codex"?"native":"alternate",label:"Model",isDefault:true,efforts:["high"]}]}};
		if(route==="/api/v1/projects/{id}") return {data:{status:"ok",project}};
		if(route.endsWith("/conversation/config-options")) return {data:{options:[{id:"model",type:"select",currentValue:"alternate",choices:[{value:"alternate",name:"Alternate"}]},{id:"effort",type:"select",currentValue:"high",choices:[{value:"high",name:"High"}]}]}};
		if(route.endsWith("/conversation/models")) return {data:{selected:path.sessionId==="new"?destinationSettings:sourceSettings,models:[{id:path.sessionId==="new"?"alternate":"native",default:true,efforts:["high"]}]}};
		if(path?.sessionId==="new") return {data:snapshot("new",{settings:destinationSettings})};
		if(path?.sessionId==="a") return {data:snapshot("a",{settings:sourceSettings,turns:completed})};
		return reply(route,options);
	});
	mocks.post.mockImplementation(async route=>route.endsWith("/delegate")?{data:{workerId:"new"}}:{data:{id:"turn"}});
	const {client,view}=setup(true);
	await screen.findByText("Architect recommendation");
	fireEvent.change(screen.getByLabelText("Message"),{target:{value:"Explain the architecture. Do not modify files."}});
	const send=await screen.findByRole("button",{name:"Send group message to AI Architect"});
	await waitFor(()=>expect(send).toBeEnabled());
	expect(mocks.post).not.toHaveBeenCalled();
	fireEvent.click(send);
	await waitFor(()=>expect(mocks.post).toHaveBeenCalledTimes(2));
	expect(mocks.post.mock.calls[0][1].body).toMatchObject({projectId:"p",teamMemberId:"a",agent:"claude-code",accountId:"alternate",brief:""});
	const payload=mocks.post.mock.calls[1][1];
	expect(payload.params.path.sessionId).toBe("new");
	expect(payload.body.text).not.toContain("Architect recommendation");
	expect(payload.body.text).not.toContain("Private reply");
	expect(payload.body.clientMessageId).toBe(mocks.post.mock.calls[0][1].body.clientRequestId);
	await waitFor(()=>expect(screen.getByLabelText("Message")).toHaveValue(""));
	view.unmount();client.clear();
});

it.each(["agy","codex"] as const)("uses the completed logical source instead of a newer empty %s conversation",async provider=>{
	const scoped=[...sessions.map(s=>({...s,projectId:"p"})),{...sessions[0],id:"empty",projectId:"p",harness:"agy",updatedAt:"2026-12-30T12:00:00Z"}];
	const sourceSettings={approvalMode:"accept-edits" as const,model:"native",reasoningEffort:"high"};
	const targetSettings={approvalMode:"accept-edits" as const,model:"gemini-pro"};
	const completed=[{id:"a-turn",state:"completed"},{id:"a-dm",state:"completed"}] as Snapshot["turns"];
	const accounts=[{id:"c",provider:"codex",kind:"subscription",signedIn:true,loggedIn:true},{id:"g",provider:"agy",kind:"subscription",signedIn:true,loggedIn:true}];
	mocks.get.mockImplementation(async(route,options)=>{
		const path=options?.params?.path;
		if(route==="/api/v1/sessions")return {data:{sessions:scoped}};
		if(route==="/api/v1/settings/workforce")return {data:{members:[],revision:"r"}};
		if(route==="/api/v1/agents")return {data:{installed:[]}};
		if(route==="/api/v1/agents/accounts")return {data:{accounts}};
		if(route.includes("/accounts/sessions/"))return {data:path.sessionId==="empty"?{agy:"g"}:{codex:"c"}};
		if(route.endsWith("/conversation/config-options"))return {data:{options:[{id:"model",type:"select",currentValue:"gemini-pro",choices:[{value:"gemini-pro",name:"Gemini Pro"}]}]}};
		if(route.endsWith("/conversation/models"))return {data:{selected:sourceSettings,models:[{id:"native",default:true,efforts:["high"]}]}};
		if(path?.sessionId==="empty")return {data:snapshot("empty",{settings:targetSettings})};
		if(path?.sessionId==="a")return {data:snapshot("a",{settings:sourceSettings,turns:completed})};
		return reply(route,options);
	});
	const {client,view}=setup(true);
	await screen.findByText("Architect recommendation");
	fireEvent.change(screen.getByLabelText("Mention agent"),{target:{value:provider==="agy"?"empty":"a"}});
	fireEvent.change(screen.getByLabelText("Message"),{target:{value:"Recall the recommendation. Do not modify files."}});
	const send=await screen.findByRole("button",{name:"Send group message to AI Architect"});
	await waitFor(()=>expect(send).toBeEnabled());
	fireEvent.click(send);
	await waitFor(()=>expect(mocks.post).toHaveBeenCalledTimes(1));
	const payload=mocks.post.mock.calls[0][1];
	expect(payload.params.path.sessionId).toBe(provider==="agy"?"empty":"a");
	if(provider==="agy"){
		expect(payload.body.text).toContain('"sourceSession":"a"');
		expect(payload.body.text).not.toContain("Architect recommendation");
		expect(payload.body.text).not.toContain("Private reply");
	} else expect(payload.body.text).toBe("Recall the recommendation. Do not modify files.");
	await waitFor(()=>expect(screen.getByLabelText("Message")).toHaveValue(""));
	view.unmount();client.clear();
});

describe("live execution policy catalog", () => {
	it("offers a bound Codex conversation's actual models, not the static provider catalog", async () => {
		mocks.get.mockImplementation(async (route) => {
			if (route.endsWith("/conversation/models")) return { data: { models: [
				{ id: "live-only", displayName: "Live only", efforts: ["low", "high"], default: true },
			] } };
			return { data: { models: [{ id: "static-only", label: "Static only", efforts: ["medium"] }] } };
		});
		const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const onOverride = vi.fn();
		render(<QueryClientProvider client={client}><TeamExecutionPolicy project="p" member="d" hint="codex" sessionId="d" onOverride={onOverride}/></QueryClientProvider>);
		await waitFor(()=>expect(screen.getByLabelText("Apply to")).toBeEnabled());
		fireEvent.change(screen.getByLabelText("Apply to"), { target: { value: "message" } });
		await screen.findByRole("option", { name: "Locked · Live only" });
		const effort = screen.getByRole("combobox", { name: /^Reasoning effort$/ });
		expect(effort).toHaveAttribute("aria-label", "Reasoning effort");
		expect(screen.queryByRole("option", { name: "Locked · Static only" })).toBeNull();
		fireEvent.change(screen.getByLabelText("Model", { exact: true }), { target: { value: "live-only" } });
		expect(onOverride).toHaveBeenCalledWith({ model: { provider: "codex", id: "live-only" } });
		expect(mocks.get).toHaveBeenCalledWith("/api/v1/sessions/{sessionId}/conversation/models", { params: { path: { sessionId: "d" } } });
	});
});

it.each([12,0])("routes explicit metered API sends without native execution (estimated micros: %i)", async(estimate)=>{
 const provider={id:"deepseek",name:"DeepSeek",enabled:true,models:[{id:"deepseek-flash",efforts:["none","high"]}]};
 let receipts:unknown[]=[];
 mocks.get.mockImplementation(async(route,options)=>{
  if(route==="/api/v1/settings/api-providers")return {data:{providers:[provider]}};
  if(route.includes("/api-team-messages"))return {data:{receipts}};
  if(route==="/api/v1/settings/workforce")return {data:{revision:"v",members:[]}};
  return reply(route,options);
 });
 mocks.post.mockImplementation(async(_route,options)=>{
  const receipt={...options.body,projectId:"p",createdAt:"2026-12-31T00:00:00Z",memberName:"AI QA Engineer",providerName:"DeepSeek",status:"completed",response:"API answer",inputTokens:10,outputTokens:5,estimatedMicros:estimate,reservedMicros:estimate?20:0};
  receipts=[receipt];return {data:receipt};
 });
 const {client,view}=setup(true);
 await screen.findByText("Architect recommendation");
 fireEvent.click(await screen.findByRole("button",{name:"Metered API"}));
 fireEvent.change(screen.getByLabelText("Mention agent"),{target:{value:"q"}});
 fireEvent.change(screen.getByLabelText("API providers"),{target:{value:"deepseek"}});
 fireEvent.change(screen.getByLabelText("API model"),{target:{value:"deepseek-flash"}});
 fireEvent.change(screen.getByLabelText("API reasoning effort"),{target:{value:"high"}});
 fireEvent.change(screen.getByLabelText("Message"),{target:{value:"Review test plan"}});
 expect(mocks.post).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole("button",{name:"Send via metered API"}));
 await screen.findByText("API answer");
 expect(screen.getByText(estimate? /\$0\.000012 estimated/ : /15 tokens.*Cost unavailable/)).toBeTruthy();
 expect(mocks.post).toHaveBeenCalledTimes(1);
 expect(mocks.post).toHaveBeenCalledWith("/api/v1/projects/{id}/api-team-messages",{params:{path:{id:"p"}},body:{id:expect.any(String),memberId:"q",providerId:"deepseek",model:"deepseek-flash",effort:"high",text:"Review test plan",allowMetered:true}});
 expect(mocks.patch).not.toHaveBeenCalled();
 view.unmount();client.clear();
});

it("hands completed native group context to the same API agent without leaking DMs and freezes retries", async()=>{
 const provider={id:"deepseek",name:"DeepSeek",enabled:true,models:[{id:"deepseek-flash",efforts:["none","high"]}]};
 mocks.get.mockImplementation(async(route,options)=>{
  if(route==="/api/v1/settings/api-providers")return {data:{providers:[provider]}};
  if(route.includes("/api-team-messages"))return {data:{receipts:[]}};
  if(route==="/api/v1/settings/workforce")return {data:{revision:"v",members:[]}};
  if(route==="/api/v1/sessions")return {data:{sessions:sessions.map(s=>({...s,projectId:"p"}))}};
  if(options.params?.path?.sessionId==="a")return {data:snapshot("a",{turns:[{id:"a-turn",state:"completed",completedAt:"2026-01-01T00:00:01Z"},{id:"a-dm",state:"completed"}] as Snapshot["turns"]})};
  return reply(route,options);
 });
 mocks.post.mockResolvedValue({error:{message:"Delivery uncertain"}});
 const {client,view}=setup(true);
 await screen.findByText("Architect recommendation");
 fireEvent.click(await screen.findByRole("button",{name:"Metered API"}));
 fireEvent.change(screen.getByLabelText("Mention agent"),{target:{value:"a"}});
 fireEvent.change(screen.getByLabelText("Message"),{target:{value:"Recall the recommendation. Do not modify files."}});
 const send=()=>screen.getByRole("button",{name:"Send via metered API"});
 fireEvent.click(send());
 await waitFor(()=>expect(mocks.post).toHaveBeenCalledTimes(1));
 const body=mocks.post.mock.calls[0][1].body;
 expect(body.text).toContain('"sourceSession":"a"');
 expect(body.text).not.toContain("Architect recommendation");
 expect(body.text).not.toContain("Private reply");
 await waitFor(()=>expect(send()).toBeEnabled());
 fireEvent.click(send());
 await waitFor(()=>expect(mocks.post).toHaveBeenCalledTimes(2));
 expect(mocks.post.mock.calls[1][1].body).toEqual(body);
 view.unmount();client.clear();
});

it("attaches newer same-member API context to a native read-only group send, not the foreign member receipt",async()=>{
 let settings={approvalMode:"accept-edits" as const, model:"native",reasoningEffort:"low"};
 const account={authenticationState:"authenticated" as const,authMode:"chatgpt",planLabel:"team"};
 const provider={id:"deepseek",name:"DeepSeek",enabled:true,models:[{id:"deepseek-flash",efforts:["none"]}]};
 const r={id:"api1",projectId:"scope",memberId:"q",providerId:"deepseek",providerName:"DeepSeek",memberName:"AI QA Engineer",model:"deepseek-flash",effort:"none",status:"completed",text:"API request",response:"API continuity nonce",createdAt:"2026-12-31T00:00:00Z",inputTokens:5,outputTokens:2,estimatedMicros:0,reservedMicros:0};
 mocks.get.mockImplementation(async(route,options)=>{
  if(route==="/api/v1/settings/api-providers")return {data:{providers:[provider]}};
  if(route.includes("/api-team-messages"))return {data:{receipts:[r,{...r,id:"foreign",memberId:"a",response:"Foreign nonce"}]}};
  if(route==="/api/v1/settings/workforce")return {data:{revision:"v",members:[]}};
  if(route==="/api/v1/sessions")return {data:{sessions:sessions.map(s=>({...s,projectId:"p"}))}};
  if(route.endsWith("/conversation/models"))return {data:{selected:settings,models:[{id:"native",efforts:["low","high"]}]}};
  if(options.params?.path?.sessionId==="q")return {data:snapshot("q",{settings,account})};
  return reply(route,options);
 });
 mocks.patch.mockImplementation(async(_route,options)=>{settings={...settings,reasoningEffort:options.body.reasoningEffort};return {data:settings};});
 const {client,view}=setup(true);
 await screen.findByText("API continuity nonce");
 fireEvent.change(screen.getByLabelText("Mention agent"),{target:{value:"q"}});
 fireEvent.change(screen.getByLabelText("Message"),{target:{value:"Recall the value. Do not modify files."}});
 const send=screen.getByRole("button",{name:"Send group message to AI QA Engineer"});
 await waitFor(()=>expect(send).toBeEnabled());
 fireEvent.click(send);
 await waitFor(()=>expect(mocks.post).toHaveBeenCalledTimes(1));
 const wire=mocks.post.mock.calls[0][1].body.text;
 expect(wire).not.toContain("API continuity nonce");
 expect(wire).not.toContain("Foreign nonce");
 expect(wire).toContain('"sourceReceipt":"api1"');
 view.unmount();client.clear();
});

it("keeps a pending API delivery's exact request until the same receipt settles", async()=>{
 const provider={id:"deepseek",name:"DeepSeek",enabled:true,models:[{id:"deepseek-flash",efforts:["none"]}]};
 let receipts:unknown[]=[];
 mocks.get.mockImplementation(async(route,options)=>{
  if(route==="/api/v1/settings/api-providers")return {data:{providers:[provider]}};
  if(route.includes("/api-team-messages"))return {data:{receipts}};
  if(route==="/api/v1/settings/workforce")return {data:{revision:"v",members:[]}};
  return reply(route,options);
 });
 let polls=0;
 mocks.post.mockImplementation(async(_route,options)=>{
  const pending=++polls===1;
  const receipt={...options.body,projectId:"p",createdAt:"2026-12-31T00:00:00Z",memberName:"AI QA Engineer",providerName:"DeepSeek",model:"deepseek-flash",status:pending?"pending":"completed",response:pending?"":"Recovered answer",inputTokens:pending?0:10,outputTokens:pending?0:5,estimatedMicros:0,reservedMicros:20};
  receipts=[receipt];return {data:receipt};
 });
 const {client,view}=setup(true);
 await screen.findByText("Architect recommendation");
 fireEvent.click(await screen.findByRole("button",{name:"Metered API"}));
 fireEvent.change(screen.getByLabelText("Mention agent"),{target:{value:"q"}});
 fireEvent.change(screen.getByLabelText("Message"),{target:{value:"Review the plan"}});
 const send=()=>screen.getByRole("button",{name:"Send via metered API"});
 fireEvent.click(send());
 await waitFor(()=>expect(screen.getAllByText("Request in progress. Retry unchanged to check the same receipt.").length).toBeGreaterThan(0));
 expect(screen.getByLabelText("Message")).toHaveValue("Review the plan");
 expect(mocks.post).toHaveBeenCalledTimes(1);
 const body=mocks.post.mock.calls[0][1].body;
 await waitFor(()=>expect(send()).toBeEnabled());
 fireEvent.click(send());
 await screen.findByText("Recovered answer");
 expect(mocks.post).toHaveBeenCalledTimes(2);
 expect(mocks.post.mock.calls[1][1].body).toEqual(body);
 await waitFor(()=>expect(screen.getByLabelText("Message")).toHaveValue(""));
 view.unmount();client.clear();
});

it("refuses native to API continuity while a source conversation is busy",async()=>{
 const provider={id:"deepseek",name:"DeepSeek",enabled:true,models:[{id:"deepseek-flash",efforts:["none"]}]};
 mocks.get.mockImplementation(async(route,options)=>{
  if(route==="/api/v1/settings/api-providers")return {data:{providers:[provider]}};
  if(route.includes("/api-team-messages"))return {data:{receipts:[]}};
  if(route==="/api/v1/settings/workforce")return {data:{revision:"v",members:[]}};
  if(route==="/api/v1/sessions")return {data:{sessions:sessions.map(s=>({...s,projectId:"p"}))}};
  if(options.params?.path?.sessionId==="a")return {data:snapshot("a",{controller:"busy",turns:[{id:"inflight",state:"running"}] as Snapshot["turns"]})};
  return reply(route,options);
 });
 const {client,view}=setup(true);
 await screen.findByText("Architect recommendation");
 fireEvent.click(await screen.findByRole("button",{name:"Metered API"}));
 fireEvent.change(screen.getByLabelText("Mention agent"),{target:{value:"a"}});
 fireEvent.change(screen.getByLabelText("Message"),{target:{value:"Recall the recommendation. Do not modify files."}});
 fireEvent.click(screen.getByRole("button",{name:"Send via metered API"}));
 await screen.findByText("Wait for the current agent request to finish before switching providers.");
 expect(mocks.post).not.toHaveBeenCalled();
 expect(screen.getByLabelText("Message")).toHaveValue("Recall the recommendation. Do not modify files.");
 view.unmount();client.clear();
});

it("refuses API to native continuity while the same member has a live API receipt",async()=>{
 let settings={approvalMode:"accept-edits" as const, model:"native",reasoningEffort:"low"};
 const account={authenticationState:"authenticated" as const,authMode:"chatgpt",planLabel:"team"};
 const provider={id:"deepseek",name:"DeepSeek",enabled:true,models:[{id:"deepseek-flash",efforts:["none"]}]};
 const receipt={id:"api1",projectId:"scope",memberId:"q",providerId:"deepseek",providerName:"DeepSeek",memberName:"AI QA Engineer",model:"deepseek-flash",effort:"none",status:"pending",text:"API request",response:"",createdAt:"2026-12-31T00:00:00Z",inputTokens:0,outputTokens:0,estimatedMicros:0,reservedMicros:20};
 mocks.get.mockImplementation(async(route,options)=>{
  if(route==="/api/v1/settings/api-providers")return {data:{providers:[provider]}};
  if(route.includes("/api-team-messages"))return {data:{receipts:[receipt]}};
  if(route==="/api/v1/settings/workforce")return {data:{revision:"v",members:[]}};
  if(route==="/api/v1/sessions")return {data:{sessions:sessions.map(s=>({...s,projectId:"p"}))}};
  if(route.endsWith("/conversation/models"))return {data:{selected:settings,models:[{id:"native",efforts:["low","high"]}]}};
  if(options.params?.path?.sessionId==="q")return {data:snapshot("q",{settings,account})};
  return reply(route,options);
 });
 mocks.patch.mockImplementation(async(_route,options)=>{settings={...settings,reasoningEffort:options.body.reasoningEffort};return {data:settings};});
 const {client,view}=setup(true);
 await screen.findByText("API request");
 fireEvent.change(screen.getByLabelText("Mention agent"),{target:{value:"q"}});
 fireEvent.change(screen.getByLabelText("Message"),{target:{value:"Recall the value. Do not modify files."}});
 const send=screen.getByRole("button",{name:"Send group message to AI QA Engineer"});
 await waitFor(()=>expect(send).toBeEnabled());
 fireEvent.click(send);
 await screen.findByText("Wait for the current agent request to finish before switching providers.");
 expect(mocks.post).not.toHaveBeenCalled();
 expect(screen.getByLabelText("Message")).toHaveValue("Recall the value. Do not modify files.");
 view.unmount();client.clear();
});

describe("team usage dashboard", () => {
	it("shows the authoritative direct ledger separately from native usage, including unknown and held amounts", async () => {
		const summary = directAPIUsageFixture("q");
		mocks.get.mockImplementation(async (route, options) => {
			if (route === "/api/v1/usage/report") return { data: { days: 7, periods: ["2027-01-02"], rows: [{
				period: "2027-01-02", harness: "codex", model: "native-model", speed: "standard", events: 1, pricedEvents: 1,
				inputTokens: 200, cacheReadTokens: 100, cacheWriteTokens: 0, outputTokens: 100,
				inputCostNanos: 200000000, cacheReadCostNanos: 100000000, cacheWriteCostNanos: 0, outputCostNanos: 200000000,
				costNanos: 500000000, premiumNanos: 0, cacheSavingsNanos: 0,
			}], sessions: [{ sessionId: "q", projectId: "p", harness: "codex", title: "QA native", events: 1, pricedEvents: 1, tokens: 400, costNanos: 500000000, lastUsedAt: "2027-01-02T00:00:00Z" }], since: "2026-12-27T00:00:00Z", until: "2027-01-03T00:00:00Z", resolution: "day", timeZone: "UTC" } };
			if (route.includes("/api-team-messages")) return { data: { receipts: [], usage: summary } };
			if (route === "/api/v1/settings/api-providers") return { data: { providers: [] } };
			return reply(route, options);
		});
		setup(true);
		await screen.findByText("Architect recommendation");
		fireEvent.click(screen.getByRole("button", { name: /^Direct messages$/ }));
		fireEvent.click(screen.getByRole("button", { name: /^Token usage$/ }));
		const region = within(await screen.findByRole("region", { name: "Direct API usage" }));
		expect(await region.findByText("12,060 tokens")).toBeVisible();
		expect(region.getAllByText("Recorded cost estimate: $1.20", { exact: true })[0]).toBeVisible();
		expect(region.getAllByText("Outstanding reservations: $0.25", { exact: true })[0]).toBeVisible();
		expect(region.getByText("Receipts with incomplete token usage: 2")).toBeVisible();
		expect(region.getAllByText("Receipts with unknown reservation: 1")[0]).toBeVisible();
		expect(region.getByText("12,000 tokens")).toBeVisible();
		expect(region.getByText("retired-member")).toBeVisible();
		expect(region.queryByText("$1.45")).toBeNull();
		expect(screen.getByRole("heading", { name: "Native usage" })).toBeVisible();
		expect(await screen.findByText("Estimated API-equivalent cost: $0.50")).toBeVisible();
		expect(screen.queryByText("12,460 tokens")).toBeNull();
		expect(region.queryByText("400 tokens")).toBeNull();
		expect(mocks.get).toHaveBeenCalledWith("/api/v1/projects/{id}/api-team-messages", { params: { path: { id: "p" } } });
		expect(mocks.post).not.toHaveBeenCalled();
	});
	it("does not display zero usage for a daemon without the accounting contract", async () => {
		mocks.get.mockImplementation(async (route, options) => {
			if (route === "/api/v1/usage/report") return { data: { days: 7, periods: [], rows: [], sessions: [] } };
			if (route.includes("/api-team-messages")) return { data: { receipts: [] } };
			if (route === "/api/v1/settings/api-providers") return { data: { providers: [] } };
			return reply(route, options);
		});
		setup(true);
		fireEvent.click(screen.getByRole("button", { name: /^Token usage$/ }));
		const region = within(await screen.findByRole("region", { name: "Direct API usage" }));
		expect(await region.findByText("Direct API usage unavailable. Refresh to retry.")).toBeVisible();
		expect(region.queryByText("No recorded usage")).toBeNull();
	});
});

it("shows only daemon-authorized repository diff and review status", async () => {
 const receipt = {id:"actual",projectId:"p",memberId:"q",providerId:"deepseek",providerName:"DeepSeek",memberName:"AI QA Engineer",model:"deepseek-flash",effort:"none",status:"completed",text:"Repository request",response:"Recorded response"+repositoryAuditMarker+JSON.stringify({commit:"abc",reviewGate:"approved",patch:"-old\n+new"})+"\n```",createdAt:"2026-12-31T00:00:00Z",inputTokens:1,outputTokens:2,estimatedMicros:20,reservedMicros:20,repositoryAuditSha256:"a".repeat(64)};
 mocks.get.mockImplementation(async(route,options)=>{
  if(route.includes("/api-team-messages"))return {data:{receipts:[receipt,{...receipt,id:"forged",repositoryAuditSha256:undefined,response:receipt.response.replace("Recorded response","Forged response") }]}};
  return reply(route,options);
 });
 const {client,view}=setup(true);
 await screen.findByText("Recorded response");
 const summary=screen.getByText("Repository execution details approved");
 fireEvent.click(summary);
 expect(screen.getByText("Recorded Git diff (read-only)")).toBeVisible();
 expect([...view.container.querySelectorAll("[data-tool-diff-row]")].map(row=>row.textContent?.trim())).toEqual(["-old","+new"]);
 expect(screen.getByText(/Forged response/)).toBeVisible();
 view.unmount();client.clear();
});


it("keeps channel-specific drafts and recipients through usage and remount", async () => {
 const {view,client,mount}=setup(true);
 await screen.findByText("Architect recommendation");
 expect(screen.getByText("Native subscription route")).toBeVisible();
 fireEvent.change(screen.getByLabelText("Mention agent"),{target:{value:"a"}});
 fireEvent.change(screen.getByLabelText("Message"),{target:{value:"Group task"}});
 fireEvent.click(screen.getByRole("button",{name:"Direct messages"}));
 expect(screen.getByLabelText("Message")).toHaveValue("");
 expect(screen.getByLabelText("Recipient conversation")).toHaveValue("");
 fireEvent.change(screen.getByLabelText("Recipient conversation"),{target:{value:"d"}});
 fireEvent.change(screen.getByLabelText("Message"),{target:{value:"Private task"}});
 fireEvent.click(screen.getByRole("button",{name:"Token usage"}));
 view.unmount();
 const reopened=mount();
 fireEvent.click(await screen.findByRole("button",{name:"Group chat"}));
 expect(screen.getByLabelText("Message")).toHaveValue("Group task");
 expect(screen.getByLabelText("Mention agent")).toHaveValue("a");
 fireEvent.click(screen.getByRole("button",{name:"Direct messages"}));
 expect(screen.getByLabelText("Message")).toHaveValue("Private task");
 expect(screen.getByLabelText("Recipient conversation")).toHaveValue("d");
 expect(mocks.post).not.toHaveBeenCalled();
 reopened.unmount();client.clear();
});

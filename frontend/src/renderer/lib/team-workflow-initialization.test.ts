import { beforeEach, describe, expect, it, vi } from "vitest";
import type { components } from "../../api/schema";
import { initializeWorkflow, workflowAccounts } from "./team-workflow-initialization";
import { recommendWorkflowTeam, type WorkforceMember } from "./workforce-routing";

const mock = vi.hoisted(()=>({get:vi.fn(),post:vi.fn(),put:vi.fn()}));
vi.mock("./api-client",async original=>({...await original<typeof import("./api-client")>(),apiClient:{GET:mock.get,POST:mock.post,PUT:mock.put}}));
const members: WorkforceMember[] = ["Architect","Developer","QA Engineer","Database Engineer","Game Designer","Mobile Developer"].map((role,i)=>({id:"m"+i,name:"AI "+role,role}));
type Account=components["schemas"]["AgentAccountResponse"];
type Session=components["schemas"]["ControllersSessionView"];
const account=(provider:string,id:string,kind="subscription")=>({provider,id,kind,loggedIn:true,signedIn:true,default:true} as Account);
const accounts=[account("codex","c"),account("claude","cl"),account("agy","g"),account("opencode","o"),account("codex","api","api_key")];
const participants=members.slice(0,3).map(member=>({member,accountId:"c"}));
const launchIds=["one","two","three"];
let roster:WorkforceMember[], sessions:Session[], bindings:Record<string,string>;
function fixture() {
	roster=[];sessions=[];bindings={};
	mock.get.mockImplementation(async(route,options)=>{
		if(route==="/api/v1/projects/{id}")return {data:{status:"ok",project:{id:"p",configRevision:"rev",config:{teamMembers:roster}}}};
		if(route==="/api/v1/agents/accounts")return {data:{accounts}};
		if(route==="/api/v1/sessions")return {data:{sessions}};
		const id=options.params.path.sessionId;
		if(route.endsWith("/conversation"))return {data:{sessionId:id,controller:"ready",settings:{approvalMode:"accept-edits"}}};
		if(route.includes("/accounts/sessions/"))return {data:{codex:bindings[id],claude:bindings[id]}};
		throw Error(route);
	});
	mock.put.mockImplementation(async(_route,options)=>{roster=options.body.config.teamMembers;return {data:{project:{id:"p",config:{teamMembers:roster}}}};});
	mock.post.mockImplementation(async(route,options)=>{
		if(route!=="/api/v1/orchestrators/delegate")throw Error(route);
		const body=options.body;const id=body.clientRequestId;
		if(!sessions.some(s=>s.id===id))sessions.push({id,projectId:"p",teamMemberId:body.teamMemberId,harness:body.agent,mode:"chat",provisionState:"ready"} as Session);
		bindings[id]=body.accountId;
		return {data:{workerId:id}};
	});
}
beforeEach(()=>{vi.resetAllMocks();fixture();});
describe("new project workflow",()=>{
	it("plans domain-specific identities from global templates without mutation",()=>{
		const candidates=members.map(member=>({member}));
		expect(recommendWorkflowTeam("Review architecture",candidates)).toEqual(["member:m0","member:m1","member:m2"]);
		expect(recommendWorkflowTeam("Optimize SQLite database",candidates)).toEqual(["member:m3","member:m1","member:m2"]);
		expect(recommendWorkflowTeam("Improve gameplay on Android",candidates)).toEqual(["member:m4","member:m5","member:m2"]);
		expect(mock.post).not.toHaveBeenCalled();
	});
	it("binds one roster, launches three blank chats, verifies their exact project and account; retry is idempotent",async()=>{
		const result=await initializeWorkflow("p",participants,"run",false,vi.fn(),launchIds);
		expect(result).toEqual({id:"run",architect:"one",developer:"two",reviewer:"three"});
		expect(mock.put).toHaveBeenCalledTimes(1);
		expect(mock.post).toHaveBeenCalledTimes(3);
		for(const [i,call] of mock.post.mock.calls.entries()) expect(call[1].body).toMatchObject({projectId:"p",brief:"",accountId:"c",teamMemberId:participants[i].member.id,clientRequestId:launchIds[i]});
		await initializeWorkflow("p",participants,"run",false,vi.fn(),launchIds);
		expect(sessions).toHaveLength(3);
		expect(mock.put).toHaveBeenCalledTimes(1);
	});
	it("permits verified mixed implementation only, never metered or unknown accounts",async()=>{
		expect(workflowAccounts(accounts,false).map(a=>a.id)).toEqual(["c"]);
		expect(workflowAccounts(accounts,true).map(a=>a.id)).toEqual(["c","cl","g"]);
		const mixed=participants.map((p,i)=>({...p,accountId:i===1?"cl":"c"}));
		await expect(initializeWorkflow("p",mixed,"run",false,vi.fn(),launchIds)).rejects.toThrow("verified subscription");
		expect(mock.put).not.toHaveBeenCalled();
		await initializeWorkflow("p",mixed,"run",true,vi.fn(),launchIds);
		expect(sessions.map(s=>s.harness)).toEqual(["codex","claude-code","codex"]);
	});
	it("fails before provisioning a foreign project session or duplicate identity",async()=>{
		await expect(initializeWorkflow("p",[participants[0],participants[0],participants[2]],"run",false,vi.fn(),launchIds)).rejects.toThrow("distinct");
		const foreign={id:"foreign",projectId:"other",teamMemberId:members[0].id,harness:"codex",mode:"chat"} as Session;
		sessions.push(foreign);
		await expect(initializeWorkflow("p",[{member:members[0],session:foreign},...participants.slice(1)],"run",false,vi.fn(),launchIds)).rejects.toThrow("no longer eligible");
		expect(mock.post).not.toHaveBeenCalled();expect(mock.put).not.toHaveBeenCalled();
	});
});

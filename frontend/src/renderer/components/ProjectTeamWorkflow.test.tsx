import { executionPolicyFixture } from "../test/execution-policy-fixture";
import { executionRouteFixture } from "../test/execution-route-fixture";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ProjectTeamWorkflow } from "./ProjectTeamWorkflow";
import type { components } from "../../api/schema";

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn() }));
vi.mock("../lib/api-client", async (original) => ({ ...await original<typeof import("../lib/api-client")>(), apiClient: { GET: mocks.get, POST: (route:string,options:Parameters<typeof executionPolicyFixture>[0]|Parameters<typeof executionRouteFixture>[0]) => route==="/api/v1/settings/execution-policy"?Promise.resolve(executionPolicyFixture(options as Parameters<typeof executionPolicyFixture>[0])):route==="/api/v1/settings/execution-route"?Promise.resolve(executionRouteFixture(options as Parameters<typeof executionRouteFixture>[0])):mocks.post(route,options), PUT: mocks.put, PATCH: mocks.patch } }));

describe("team knowledge probe", () => {

 it.each([false,true])("previews and launches the recommended team only after approval (inline=%s)", async (inline) => {
  const members = ["Architect","Developer","QA Engineer","Database Engineer","Security Engineer","Frontend Developer"].map((role,i)=>({id:"m"+i,name:"AI "+role,role}));
  const project: components["schemas"]["Project"] = {id:"p2",name:"p2",kind:"single_repo",path:"/tmp/p2",repo:"example/p2",defaultBranch:"main",folderMissing:false,config:{teamMembers:[]}};
  const sessions: Record<string,unknown>[]=[];
  const nativeSettings={approvalMode:"accept-edits",model:"native",reasoningEffort:"high"};
  mocks.get.mockReset(); mocks.post.mockReset(); mocks.put.mockReset();
  mocks.get.mockImplementation(async(route,options)=>{
   if(route.endsWith("/team-workflow"))return {data:{state:"idle",turnIds:[]}};
   if(route.endsWith("/workforce"))return {data:{members,revision:"r"}};
   if(route.endsWith("/agents/accounts"))return {data:{accounts:[{id:"c",provider:"codex",kind:"subscription",loggedIn:true,signedIn:true,default:true}]}};
   if(route==="/api/v1/projects/{id}")return {data:{status:"ok",project}};
   if(route==="/api/v1/sessions")return {data:{sessions}};
   if(route.endsWith("/conversation"))return {data:{sessionId:options.params.path.sessionId,controller:"ready",settings:nativeSettings}};
   if(route.endsWith("/conversation/models"))return {data:{selected:nativeSettings,models:[{id:"native",default:true,efforts:["high"]}]}};
   if(route.endsWith("/settings"))return {data:{harnessDefaults:{}}};
   if(route.includes("/accounts/sessions/"))return {data:{codex:"c"}};
   throw Error(route);
  });
  mocks.put.mockImplementation(async(_route,opts)=>({data:{project:{...project,config:opts.body.config}}}));
  mocks.post.mockImplementation(async(route,opts)=>{
   if(route.endsWith("/delegate")){
    const id="s"+sessions.length;
    sessions.push({id,projectId:"p2",mode:"chat",harness:"codex",teamMemberId:opts.body.teamMemberId,provisionState:"ready"});
    return {data:{workerId:id}};
   }
   if(route.endsWith("/team-workflow"))return {data:{state:"running"}};
   throw Error(route);
  });
  const qc=new QueryClient({defaultOptions:{queries:{retry:false}}});
  const view=render(<QueryClientProvider client={qc}><ProjectTeamWorkflow project={project} sessions={[]} inline={inline} initialGoal={inline?"Review SQLite database security and frontend React":""}/></QueryClientProvider>);
  if(!inline)fireEvent.change(screen.getByLabelText("Task or question"),{target:{value:"Review SQLite database"}});
  const start=screen.getByRole("button",{name:inline?"Approve and send to team":"Start team workflow"});
  await waitFor(()=>expect(start).toBeEnabled());
  if(inline) {
   expect(screen.getByLabelText("Participant 1")).toHaveValue("member:m4");
   expect(screen.getByLabelText("Participant 2")).toHaveValue("member:m3");
   expect(screen.getByLabelText("Participant 3")).toHaveValue("member:m5");
   expect(screen.getByLabelText("Final reviewer")).toHaveValue("member:m2");
   fireEvent.click(screen.getByRole("button",{name:"Add specialist"}));
   expect(start).toBeDisabled();
   fireEvent.click(screen.getAllByRole("button",{name:"Remove"})[3]);
   expect(start).toBeEnabled();
  } else {
   expect(screen.getByLabelText("Architect conversation")).toHaveValue("member:m3");
   expect(screen.getByLabelText("Developer conversation")).toHaveValue("member:m1");
   expect(screen.getByLabelText("QA / reviewer conversation")).toHaveValue("member:m2");
  }
  expect(mocks.post).not.toHaveBeenCalled();expect(mocks.put).not.toHaveBeenCalled();
  fireEvent.click(start);
  await waitFor(()=>expect(mocks.post.mock.calls.filter(c=>c[0].endsWith("/team-workflow"))).toHaveLength(1));
  expect(mocks.post.mock.calls.filter(c=>c[0].endsWith("/delegate"))).toHaveLength(inline?4:3);
  expect(mocks.post.mock.calls.at(-1)?.[1].body).toMatchObject(inline?{architect:"s0",developer:"s1",reviewer:"s3",participants:["s0","s1","s2","s3"],implement:false,parallel:true}:{architect:"s0",developer:"s1",reviewer:"s2",implement:false});
  view.unmount();qc.clear();
 });

 it("refreshes only the chosen existing Architect and displays actual native counts", async () => {
  const member = {id:"a1",name:"Architect",role:"Plan"};
  const project: components["schemas"]["Project"] = {id:"p1",name:"p1",kind:"single_repo",path:"/tmp/p1",repo:"example/p1",defaultBranch:"main",folderMissing:false,config:{teamMembers:[member]}};
  const session = {id:"p1-1",projectId:"p1",mode:"chat",harness:"codex",teamMemberId:"a1",displayName:"Existing chat",displayStatus:"Idle"} as unknown as components["schemas"]["ControllersSessionView"];
  mocks.get.mockReset();mocks.post.mockReset();
  mocks.get.mockResolvedValue({data:{state:"idle",turnIds:[],members:[],accounts:[]}});
  mocks.post.mockResolvedValue({data:{inventoryKnown:true,advertised:true,callSucceeded:true,nodes:5,edges:4,detail:"Native call succeeded"}});
  const qc = new QueryClient({defaultOptions:{queries:{retry:false}}});
  const view=render(<QueryClientProvider client={qc}><ProjectTeamWorkflow project={project} sessions={[session]}/></QueryClientProvider>);
  const picker=screen.getByLabelText("Architect conversation");
  await waitFor(()=>expect(picker).toBeEnabled());
  fireEvent.change(picker,{target:{value:"p1-1"}});
  fireEvent.click(screen.getByRole("button",{name:"Refresh and test Architect knowledge (no model turn)"}));
  await screen.findByText("Nodes: 5 · Edges: 4");
  expect(mocks.post).toHaveBeenCalledExactlyOnceWith("/api/v1/sessions/{sessionId}/team-knowledge/probe",{params:{path:{sessionId:"p1-1"}}});
  mocks.post.mockResolvedValueOnce({error:{error:{message:"Native chat controller is recovering"}}});
  await waitFor(()=>expect(screen.getByRole("button",{name:"Refresh and test Architect knowledge (no model turn)"})).toBeEnabled());
  fireEvent.click(screen.getByRole("button",{name:"Refresh and test Architect knowledge (no model turn)"}));
  await screen.findByText("Native chat controller is recovering");
  expect(screen.queryByText("Nodes: 5 · Edges: 4")).toBeNull();
  view.unmount();qc.clear();
 });
});

it.each(["completed","running"])("keeps the %s inline workflow details behind a compact trigger", async state => {
 const project: components["schemas"]["Project"] = {id:"p3",name:"p3",kind:"single_repo",path:"/tmp/p3",repo:"example/p3",defaultBranch:"main",folderMissing:false,config:{teamMembers:[]}};
 mocks.get.mockReset(); mocks.post.mockReset();
 mocks.get.mockImplementation(async route=>{
  if(route.endsWith("/team-workflow"))return {data:{id:"r",state,stage:4,participants:["a","b","c","d"],turnIds:["1","2","3","4"],detail:"Run summary"}};
  if(route.endsWith("/workforce"))return {data:{members:[],revision:"r"}};
  return {data:{accounts:[]}};
 });
 const qc=new QueryClient({defaultOptions:{queries:{retry:false}}});
 const view=render(<QueryClientProvider client={qc}><ProjectTeamWorkflow project={project} sessions={[]} inline planning={false}/></QueryClientProvider>);
 const summary=await screen.findByRole("button",{name:"Workflow: "+state+" · stage 4/4"});
 expect(screen.queryByText("Recorded native turns: 4")).toBeNull();
 if(state==="running")expect(screen.getByRole("button",{name:"Stop further handoffs"})).toBeEnabled();
 fireEvent.click(summary);
 expect(await screen.findByText("Recorded native turns: 4")).toBeVisible();
 expect(screen.getByText("Run summary")).toBeVisible();
 fireEvent.click(summary);
 expect(screen.queryByText("Recorded native turns: 4")).toBeNull();
 expect(mocks.post).not.toHaveBeenCalled();
 view.unmount();qc.clear();
});

it.each([
 ["waiting","Waiting for previous stages"],
 ["dispatching","Dispatching"],
 ["dispatched","Dispatched"],
 ["completed","Completed"],
 ["blocked","Handoff blocked"],
 ["unverified","Unverified"],
 ["constructor","Unverified"],
 ["unknown-future-state","Unverified"],
])("renders persisted stage state %s rather than current native session status", async (state,label) => {
 const project = {id:"ledger",name:"ledger",kind:"single_repo",path:"/tmp/ledger",repo:"example/ledger",defaultBranch:"main",folderMissing:false,config:{teamMembers:[{id:"a",name:"Architect",role:"Plan"},{id:"b",name:"QA",role:"Review"}]}} as components["schemas"]["Project"];
 mocks.get.mockReset(); mocks.post.mockReset();
 mocks.get.mockImplementation(async route=>{
  if(route.endsWith("/team-workflow"))return {data:{
   id:"run",state:"completed",stage:2,architect:"a1",developer:"b1",reviewer:"b1",participants:["a1","b1"],turnIds:["t1","t2"],reviewVerdict:"fail",
   stages:[{sessionId:"a1",memberId:"a",harness:"codex",state:"completed",turnId:"t1",model:"recorded-model",reasoningEffort:"high"},{sessionId:"b1",memberId:"b",harness:"codex",state,turnId:"t2"}]
  }};
  if(route.endsWith("/workforce"))return {data:{members:[],revision:"r"}};
  return {data:{accounts:[]}};
 });
 const qc=new QueryClient({defaultOptions:{queries:{retry:false}}});
 const view=render(<QueryClientProvider client={qc}><ProjectTeamWorkflow project={project} sessions={[]} inline planning={false}/></QueryClientProvider>);
 fireEvent.click(await screen.findByRole("button",{name:"Workflow: completed · stage 2/2"}));
 expect(await screen.findByText("Advisory review: fail (no automatic approval)")).toBeVisible();
 expect(screen.getByText("Architect · codex · recorded-model · high")).toBeVisible();
 expect(screen.getAllByText("Completed")).toHaveLength(state==="completed"?2:1);
 expect(screen.getAllByText(label)).toHaveLength(state==="completed"?2:1);
 expect(mocks.post).not.toHaveBeenCalled();
 view.unmount();qc.clear();
});

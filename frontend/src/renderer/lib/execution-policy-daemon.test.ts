import { beforeEach, expect, it, vi } from "vitest";
import { daemonExecutionPolicy, resolveDaemonExecutionPolicy, resolveDaemonRoute, readExecutionPolicy } from "./execution-routing";
const mock=vi.hoisted(()=>({post:vi.fn()}));
vi.mock("./api-client",()=>({apiClient:{POST:mock.post}}));
beforeEach(()=>{localStorage.clear();mock.post.mockReset();});

it("migrates legacy explicit Dynamic fields and uses the daemon result instead of local locks",async()=>{
 localStorage.setItem("ao.team.execution.v1:"+JSON.stringify(["p","m"]),JSON.stringify({effort:"high"}));
 mock.post.mockResolvedValue({data:{revision:"daemon",layers:{workforce:{provider:"codex"},member:{},project:{provider:"",model:{provider:"",id:""},effort:"low"}},effective:{effort:"low"},conflict:false}});
 expect(await resolveDaemonExecutionPolicy("p","m")).toEqual({effort:"low"});
 expect(mock.post).toHaveBeenCalledWith("/api/v1/settings/execution-policy",{body:{projectId:"p",memberId:"m",legacy:{workforce:{},member:{},project:{provider:"",model:{provider:"",id:""},effort:"high"}},legacyPresent:{workforce:false,member:false,project:true},message:{}}});
 expect(readExecutionPolicy("p","m")).toEqual({provider:null,model:null,effort:"low"});
});
it("fails closed on daemon failure or conflict instead of falling back to renderer locks",async()=>{
 mock.post.mockResolvedValueOnce({error:{message:"offline"}});
 await expect(resolveDaemonExecutionPolicy("p","m")).rejects.toThrow("Execution policy unavailable");
 mock.post.mockResolvedValueOnce({data:{revision:"r",layers:{workforce:{},member:{},project:{}},effective:{provider:"codex",model:{provider:"agy",id:"gemini"}},conflict:true}});
 await expect(resolveDaemonExecutionPolicy("p","m")).rejects.toThrow("conflict");
});
it("passes a revision and explicit Dynamic over the wire when saving",async()=>{
 mock.post.mockResolvedValue({data:{revision:"new",layers:{workforce:{},member:{},project:{effort:""}},effective:{},conflict:false}});
 await daemonExecutionPolicy("p","m",{},{scope:"project",policy:{effort:null},revision:"old"});
 expect(mock.post.mock.calls[0][1].body.edit).toEqual({scope:"project",policy:{effort:""},revision:"old"});
});
it("uses the daemon route and rejects a result outside the advertised catalog",async()=>{
 const models=[{id:"full",displayName:"Full",default:true,efforts:["low","high"]}];
 mock.post.mockResolvedValueOnce({data:{model:"full",effort:"high",complexity:"complex"}});
 expect(await resolveDaemonRoute("Review","codex",models,{model:"full"},{})).toEqual({model:"full",effort:"high",complexity:"complex"});
 mock.post.mockResolvedValueOnce({data:{model:"other",effort:"high",complexity:"complex"}});
 await expect(resolveDaemonRoute("Review","codex",models,{model:"full"},{})).rejects.toThrow("not resolved exactly");
});

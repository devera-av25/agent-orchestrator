import { executionRouteFixture } from "../test/execution-route-fixture";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { components } from "../../api/schema";
import { applyExecutionRoute, providerConfigModels, resolveExecutionRoute } from "./execution-routing";

const mock = vi.hoisted(()=>({get:vi.fn(),patch:vi.fn()}));
vi.mock("./api-client",()=>({apiClient:{GET:mock.get,PATCH:mock.patch,POST:(_route:string,options:Parameters<typeof executionRouteFixture>[0])=>Promise.resolve(executionRouteFixture(options))}}));
type Option = components["schemas"]["ConversationConfigOptionResponse"];
type Snapshot = components["schemas"]["ConversationSnapshotResponse"];
const option=(id:string,currentValue:string,values:string[],category?:string):Option=>({id,name:id,type:"select",currentValue,category,choices:values.map(value=>({value,name:value}))});
const settings=(model:string,reasoningEffort?:string)=>({model,reasoningEffort,approvalMode:"accept-edits" as const});
const snapshot=(model:string,effort?:string,controller="ready")=>({sessionId:"s",controller,settings:settings(model,effort),turns:[]} as unknown as Snapshot);
beforeEach(()=>{mock.get.mockReset();mock.patch.mockReset();});
describe("native provider configuration routing",()=>{
	it.each(["thinking_level","thought_level"])("changes AGY model then uses the returned %s choices",async id=>{
		const options=[option("model","gemini-flash",["gemini-flash","gemini-pro"]),option(id,"low",["low"],"thought_level")];
		const next=[option("model","gemini-pro",["gemini-flash","gemini-pro"]),option(id,"minimal",["minimal","HIGH"],"thought_level")];
		const applied=[next[0],{...next[1],currentValue:"HIGH"}];
		mock.get.mockResolvedValueOnce({data:{options}}).mockResolvedValueOnce({data:snapshot("gemini-pro","HIGH")});
		mock.patch.mockResolvedValueOnce({data:{options:next}}).mockResolvedValueOnce({data:{options:applied}});
		const result=await applyExecutionRoute("s","agy","Implement migration",{},snapshot("gemini-flash","low"),[]);
		expect(result).toMatchObject({model:"gemini-pro",effort:"HIGH"});
		expect(mock.patch.mock.calls.map(c=>[c[1].params.path.configId,c[1].body.value])).toEqual([["model","gemini-pro"],[id,"HIGH"]]);
		expect(mock.get.mock.calls[0][0]).toContain("/config-options");
	});
	it("resolves an advertised AGY combined model lock into the matching live base and level",async()=>{
		const options=[option("model","gemini-pro",["gemini-pro"]),option("thought_level","low",["low","high"],"thought_level")];
		mock.get.mockResolvedValueOnce({data:{options}}).mockResolvedValueOnce({data:snapshot("gemini-pro","high")});
		mock.patch.mockResolvedValueOnce({data:{options:[options[0],{...options[1],currentValue:"high"}]}});
		expect(await applyExecutionRoute("s","agy","Hi",{model:{provider:"agy",id:"gemini-pro-high"}},snapshot("gemini-pro","low"),[])).toMatchObject({model:"gemini-pro",effort:"high"});
		expect(mock.patch.mock.calls[0][1].body).toEqual({value:"high"});
	});
	it("ranks only advertised AGY combined variants according to task complexity",()=>{
		const models=providerConfigModels([option("model","gemini-flash-high",["gemini-flash-high","gemini-flash-low"])]);
		expect(resolveExecutionRoute("Hi","agy",models,{},{}).model).toBe("gemini-flash-low");
		expect(resolveExecutionRoute("Review","agy",models,{},{}).model).toBe("gemini-flash-high");
	});
	it("does not send a separate reasoning setting for provider-encoded variants",async()=>{
		const options=[option("model","gemini-pro-high",["gemini-pro-high"])];
		mock.get.mockResolvedValueOnce({data:{options}}).mockResolvedValueOnce({data:snapshot("gemini-pro-high")});
		expect(await applyExecutionRoute("s","agy","Review",{},snapshot("gemini-pro-high"),[])).toMatchObject({model:"gemini-pro-high",effort:undefined});
		expect(mock.patch).not.toHaveBeenCalled();
	});
	it("rejects incompatible explicit reasoning without sending an unsupported value",async()=>{
		const options=[option("model","gemini-flash",["gemini-flash","gemini-pro"]),option("thinking_level","low",["low"],"thought_level")];
		const next=[option("model","gemini-pro",["gemini-flash","gemini-pro"])];
		mock.get.mockResolvedValueOnce({data:{options}});
		mock.patch.mockResolvedValueOnce({data:{options:next}});
		await expect(applyExecutionRoute("s","agy","Review",{model:{provider:"agy",id:"gemini-pro"},effort:"high"},snapshot("gemini-flash","low"),[])).rejects.toThrow("reasoning locks");
		expect(mock.patch).toHaveBeenCalledTimes(1);
	});
	it("respects a busy recipient and never selects disabled or unavailable model choices",async()=>{
		const model=option("model","gemini-flash",["gemini-flash","gemini-pro","blocked"]);
		model.choices[2].unavailableReason="not entitled";
		const options=[model];
		expect(providerConfigModels(options,["gemini-flash"]).map(m=>m.id)).toEqual(["gemini-pro"]);
		mock.get.mockResolvedValueOnce({data:{options}});
		await expect(applyExecutionRoute("s","agy","Review",{},snapshot("gemini-flash",undefined,"busy"),[])).rejects.toThrow("queue to drain");
		expect(mock.patch).not.toHaveBeenCalled();
	});
	it("uses an advertised provider default only in fully Dynamic model/reasoning mode",()=>{
		const models=providerConfigModels([option("model","default",["default"])]);
		expect(resolveExecutionRoute("Hi","claude",models,{},{}).model).toBe("default");
		expect(()=>resolveExecutionRoute("Hi","claude",models,{},{effort:"high"})).toThrow();
		expect(()=>resolveExecutionRoute("Hi","agy",[],{},{})).toThrow();
	});
});

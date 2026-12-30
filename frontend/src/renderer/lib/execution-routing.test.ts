import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { components } from "../../api/schema";
import { chooseExecutionAccount, clearExecutionPolicy, effectiveExecutionPolicy, policyProvider, resolveExecutionRoute, saveExecutionPolicy, saveWorkforceExecutionPolicy, readExecutionPolicy, readWorkforceExecutionPolicy } from "./execution-routing";
import type { NativeTeamModel } from "./team-routing";

const models: NativeTeamModel[]=[
	{id:"full",displayName:"Full",default:true,efforts:["low","medium","high"]},
	{id:"full-mini",displayName:"Mini",default:false,efforts:["minimal","low"]},
	{id:"plain",displayName:"Plain",default:false,efforts:[]},
];
const settings={model:"full",reasoningEffort:"high",approvalMode:"accept-edits" as const};
const account=(id:string,provider:string,extra:object={})=>({id,provider,kind:"subscription",loggedIn:true,signedIn:true,...extra} as components["schemas"]["AgentAccountResponse"]);
beforeEach(()=>localStorage.clear());
afterEach(()=>localStorage.clear());
describe("independent execution preferences",()=>{
	it("selects inexpensive advertised model/effort for a greeting and restores stronger default for implementation",()=>{
		expect(resolveExecutionRoute("TASK-001: Hi. Do not modify files.","codex",models,settings,{})).toMatchObject({model:"full-mini",effort:"minimal"});
		expect(resolveExecutionRoute("Implement migration","codex",models,{...settings,model:"full-mini"},{})).toMatchObject({model:"full",effort:"high"});
	});
	it("keeps the locked model while dynamically changing reasoning",()=>{
		const policy={model:{provider:"codex" as const,id:"full"}};
		expect(resolveExecutionRoute("Hi","codex",models,settings,policy)).toMatchObject({model:"full",effort:"low"});
		expect(resolveExecutionRoute("Implement migration","codex",models,settings,policy)).toMatchObject({model:"full",effort:"high"});
	});
	it("filters dynamic models by locked reasoning",()=>{
		expect(resolveExecutionRoute("Hi","codex",models,settings,{effort:"high"})).toMatchObject({model:"full",effort:"high"});
		expect(()=>resolveExecutionRoute("Hi","codex",models,settings,{effort:"unavailable"})).toThrow();
	});
	it("honors both locks and rejects missing choices or cross-provider collisions",()=>{
		const policy={model:{provider:"codex" as const,id:"full-mini"},effort:"low"};
		expect(resolveExecutionRoute("Implement migration","codex",models,settings,policy)).toMatchObject({model:"full-mini",effort:"low"});
		expect(()=>resolveExecutionRoute("Hi","claude",models,settings,policy)).toThrow("matching native");
		expect(()=>resolveExecutionRoute("Hi","codex",models.filter(m=>m.id!=="full-mini"),settings,policy)).toThrow();
		expect(()=>policyProvider({...policy,provider:"agy"})).toThrow("conflict");
	});
	it("does not invent effort for a model that accepts none",()=>{
		expect(resolveExecutionRoute("Hi","agy",models,settings,{model:{provider:"agy",id:"plain"}}).effort).toBeUndefined();
		expect(()=>resolveExecutionRoute("Hi","agy",models,settings,{model:{provider:"agy",id:"plain"},effort:"low"})).toThrow();
	});
	it("ranks only verified subscriptions and never silently substitutes a locked provider or account",()=>{
		const accounts=[account("paid","codex",{kind:"api_key"}),account("deepseek","deepseek-harness"),account("full","codex",{limits:{windows:[{usedPercent:100}]}}),account("agy","agy",{limits:{windows:[{usedPercent:80}]}}),account("claude","claude",{limits:{windows:[{usedPercent:2}]}})];
		expect(chooseExecutionAccount(accounts,{} )?.id).toBe("claude");
		expect(chooseExecutionAccount(accounts,{provider:"codex"})).toBeUndefined();
		expect(chooseExecutionAccount(accounts,{},undefined,"paid")).toBeUndefined();
		expect(()=>chooseExecutionAccount(accounts,{provider:"agy"},"claude")).toThrow();
	});
	it("inherits workforce fields across every project and legacy identity independently",()=>{
		saveWorkforceExecutionPolicy({provider:"codex",model:{provider:"codex",id:"full"},effort:"high"});
		saveExecutionPolicy("","agent",{effort:"low"});
		saveExecutionPolicy("a","agent",{model:null});
		expect(effectiveExecutionPolicy("a","agent")).toEqual({provider:"codex",effort:"low"});
		expect(effectiveExecutionPolicy("b","agent")).toEqual({provider:"codex",model:{provider:"codex",id:"full"},effort:"low"});
		expect(effectiveExecutionPolicy("a","other")).toEqual({provider:"codex",model:{provider:"codex",id:"full"},effort:"high"});
	});
	it("supports independent message overrides without changing saved policies",()=>{
		saveWorkforceExecutionPolicy({provider:"codex",effort:"high"});
		saveExecutionPolicy("","agent",{model:{provider:"codex",id:"full"}});
		saveExecutionPolicy("a","agent",{effort:"medium"});
		expect(effectiveExecutionPolicy("a","agent",{effort:null})).toEqual({provider:"codex",model:{provider:"codex",id:"full"}});
		expect(effectiveExecutionPolicy("a","agent").effort).toBe("medium");
		clearExecutionPolicy("a","agent");
		expect(effectiveExecutionPolicy("a","agent").effort).toBe("high");
	});
	it("retains v1 whole-scope semantics and never resurrects a reset legacy policy",()=>{
		const old = (project:string) => "ao.team.execution.v1:"+JSON.stringify([project,"agent"]);
		localStorage.setItem(old(""),JSON.stringify({effort:"high"}));
		localStorage.setItem(old("a"),JSON.stringify({model:{provider:"agy",id:"plain"}}));
		saveWorkforceExecutionPolicy({provider:"codex",effort:"low"});
		expect(readExecutionPolicy("a","agent")).toEqual({provider:null,model:{provider:"agy",id:"plain"},effort:null});
		expect(effectiveExecutionPolicy("a","agent")).toEqual({model:{provider:"agy",id:"plain"}});
		expect(effectiveExecutionPolicy("b","agent")).toEqual({effort:"high"});
		clearExecutionPolicy("a","agent");
		expect(effectiveExecutionPolicy("a","agent")).toEqual({effort:"high"});
		clearExecutionPolicy("","agent");
		expect(effectiveExecutionPolicy("a","agent")).toEqual({provider:"codex",effort:"low"});
	});
	it("persists explicit Dynamic selections and fails closed for corrupt locks",()=>{
		saveWorkforceExecutionPolicy({provider:"codex",effort:"high"});
		saveExecutionPolicy("a","agent",{provider:null,effort:null});
		expect(readExecutionPolicy("a","agent")).toEqual({provider:null,effort:null});
		expect(effectiveExecutionPolicy("a","agent")).toEqual({});
		expect(readWorkforceExecutionPolicy()).toEqual({provider:"codex",effort:"high"});
		localStorage.setItem("ao.team.execution.v2:workforce",JSON.stringify({provider:"unknown"}));
		expect(()=>effectiveExecutionPolicy("a","agent")).toThrow("Invalid saved");
	});
	it("rejects conflicting locks from different layers rather than silently changing provider",()=>{
		saveWorkforceExecutionPolicy({provider:"codex"});
		saveExecutionPolicy("","agent",{model:{provider:"agy",id:"plain"}});
		expect(()=>policyProvider(effectiveExecutionPolicy("a","agent"))).toThrow("conflict");
		expect(policyProvider(effectiveExecutionPolicy("a","agent",{provider:null}))).toBe("agy");
	});
});

import {describe,it,expect} from "vitest";
import {collaborationRecommended,recommendCollaborationTeam,recommendRecipient,subscriptionAccount,nativeSubscription,subscriptionBindingAllowed,recommendWorkflowParticipants,teamProviderForHarness} from "./workforce-routing";
import type {components} from "../../api/schema";
const candidates = ["Architect","Developer","QA Engineer","Database Engineer","Frontend Developer","Security Engineer"].map((role,i)=>({member:{id:String(i),name:"AI "+role,role},sessionId:i<3?String(i):undefined}));
describe("local workforce routing",()=>{
	it("selects specialist or existing project agent without a model",()=>{
		expect(recommendRecipient("Fix the database index",candidates)?.member.role).toBe("Database Engineer");
		expect(recommendRecipient("Review architecture",candidates)?.sessionId).toBe("0");
		expect(recommendRecipient("Run regression tests",candidates)?.sessionId).toBe("2");
		expect(recommendRecipient("Implement a feature",candidates)?.sessionId).toBe("1");
	});
	it("honors an explicit mention and follows up in the same existing chat",()=>{
		expect(recommendRecipient("@AI Developer check the database",candidates)?.sessionId).toBe("1");
		expect(recommendRecipient("Proceed with that",candidates,"2")?.sessionId).toBe("2");
	});
	it("does not broadcast ambiguous or unknown mentions",()=>{
		expect(recommendRecipient("Review security and database",candidates)).toBeUndefined();
		expect(recommendRecipient("@AI Developer @AI Architect",candidates)).toBeUndefined();
		expect(recommendRecipient("@Unknown fix the bug",candidates)).toBeUndefined();
  expect(recommendRecipient("@AI DeveloperPlus fix the bug",candidates)).toBeUndefined();
  expect(recommendRecipient("@AI Developer @Unknown fix the bug",candidates)).toBeUndefined();
  const duplicate=[...candidates,{member:{id:"other",name:"Other Developer",role:"Developer"},sessionId:"other"}];
  expect(recommendRecipient("Implement a feature",duplicate)).toBeUndefined();
	});
	it("recommends distinct existing participants, never invents a missing or ambiguous role",()=>{
  expect(recommendWorkflowParticipants(candidates)).toEqual({architect:"0",developer:"1",reviewer:"2"});
  expect(recommendWorkflowParticipants([...candidates,{member:{id:"duplicate",name:"Second Architect",role:"Architect"},sessionId:"duplicate"}]).architect).toBe("");
 });
 it("recommends task-sized collaborations without overriding explicit mentions",()=>{
  expect(collaborationRecommended("Fix SQLite database")).toBe(false);
  expect(collaborationRecommended("Review database security and frontend React")).toBe(true);
  expect(collaborationRecommended("@AI Developer review database security")).toBe(false);
  expect(recommendCollaborationTeam("Review database",candidates)).toEqual(["member:3","2"]);
  expect(recommendCollaborationTeam("Review database security and frontend React",candidates)).toEqual(["member:5","member:3","member:4","2"]);
  expect(recommendCollaborationTeam("Implement database fix",candidates,true)).toEqual(["0","member:3","2"]);
 });
 it("excludes API keys, metered, and unverified accounts",()=>{
		const account={provider:"codex",kind:"subscription",loggedIn:true,signedIn:true} as components["schemas"]["AgentAccountResponse"];
		expect(subscriptionAccount(account)).toBe(true);
		expect(subscriptionAccount({...account,kind:"api_key"})).toBe(false);
		expect(subscriptionAccount({...account,provider:"claude"})).toBe(true);
  expect(subscriptionAccount({...account,provider:"agy"})).toBe(true);
  expect(teamProviderForHarness("deepseek-harness")).toBeUndefined();
  expect(teamProviderForHarness(undefined)).toBeUndefined();
  expect(subscriptionAccount({...account,limits:{fetchedAt:"2026-01-01T00:00:00Z",windows:[],extraUsage:{enabled:true}}} as typeof account)).toBe(false);
  expect(subscriptionAccount({...account,limits:{fetchedAt:"2026-01-01T00:00:00Z",windows:[{id:"quota",label:"Quota",usedPercent:100}]}} as typeof account)).toBe(false);
        expect(subscriptionAccount({...account,provider:"claude",kind:"metered"})).toBe(false);
		expect(subscriptionAccount({...account,problemKind:"rate_limited"})).toBe(false);
		const snapshot={account:{authenticationState:"authenticated",authMode:"chatgpt"}} as components["schemas"]["ConversationSnapshotResponse"];
		expect(nativeSubscription(snapshot)).toBe(true);
		expect(nativeSubscription({...snapshot,account:{authenticationState:"authenticated",authMode:"apikey"}})).toBe(false);
		expect(subscriptionBindingAllowed({...snapshot,account:{authenticationState:"unknown"}}, "sub", [{...account,id:"sub"}])).toBe(true);
		expect(subscriptionBindingAllowed({...snapshot,account:{authenticationState:"required"}}, "sub", [{...account,id:"sub"}])).toBe(false);
		expect(subscriptionBindingAllowed({...snapshot,account:{authMode:"apikey"}}, "sub", [{...account,id:"sub"}])).toBe(false);
	});
});

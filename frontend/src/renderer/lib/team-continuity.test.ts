import { describe, expect, it } from "vitest";
import type { components } from "../../api/schema";
import { apiContinuityText, chooseHandoffAccount, continuityText, latestAPIContinuity, latestContinuitySource, originalTeamText, CONTINUITY_MARKER } from "./team-continuity";
import type { NativeTeamModel } from "./team-routing";
import type { TeamProvider } from "./workforce-routing";

type Session=components["schemas"]["ControllersSessionView"];
type Snapshot=components["schemas"]["ConversationSnapshotResponse"];
type Account=components["schemas"]["AgentAccountResponse"];
const source={id:"s",projectId:"p",teamMemberId:"m",mode:"chat",harness:"codex"} as Session;
const history={sessionId:"s",controller:"ready",turns:[{id:"1",state:"completed"},{id:"2",state:"completed"},{id:"3",state:"failed"},{id:"4",state:"completed",rolledBack:true},{id:"5",state:"completed"}],
	messages:[{role:"user",turnId:"1",clientMessageId:"ao-team-group-1",text:"public request"+CONTINUITY_MARKER+"old envelope"},
		{role:"assistant",turnId:"1",text:"public result"},{role:"user",turnId:"2",clientMessageId:"ao-team-dm-2",text:"private request"},
		{role:"assistant",turnId:"2",text:"private result"},{role:"user",turnId:"3",clientMessageId:"ao-team-group-3",text:"failed request"},
		{role:"assistant",turnId:"3",text:"failed result"},{role:"user",turnId:"4",clientMessageId:"ao-team-group-4",text:"rolled back"},
		{role:"assistant",turnId:"4",text:"rolled back result"},{role:"user",turnId:"5",clientMessageId:"ao-team-group-5",text:"streaming prompt"},{role:"assistant",turnId:"5",text:"streaming secret",streaming:true}]} as unknown as Snapshot;
const account=(id:string,provider:string,used:number,extra:object={})=>({id,provider,kind:"subscription",loggedIn:true,signedIn:true,limits:{windows:[{usedPercent:used}]},...extra} as Account);
const codex=account("c","codex",80),claude=account("a","claude",5),agy=account("g","agy",0);
const catalogs=new Map<TeamProvider,NativeTeamModel[]>([["codex",[{id:"full",displayName:"Full",default:true,efforts:["low","high"]}]],["claude",[{id:"haiku",displayName:"Haiku",default:true,efforts:["low"]}]]]);
describe("provider continuity",()=>{
	it("sends only a reference for completed same-channel exchanges and preserves the actual prompt",()=>{
		const wire=continuityText("Read-only follow-up",source,history,"p","m",true);
		expect(originalTeamText(wire)).toBe("Read-only follow-up");
		expect(JSON.parse(wire.split(CONTINUITY_MARKER)[1])).toEqual({sourceSession:"s",sourceHarness:"codex",channel:"group"});
		expect(wire).not.toContain("public result");
		for(const banned of ["private","failed","rolled back","old envelope","streaming secret"]) expect(wire).not.toContain(banned);
		const dm=continuityText("Read-only follow-up",source,history,"p","m",false);
		expect(JSON.parse(dm.split(CONTINUITY_MARKER)[1]).channel).toBe("direct");expect(dm).not.toContain("private result");expect(dm).not.toContain("public result");
	});
	it("does not select mixed-channel, batched or streaming turns as sources",()=>{
		const mixed={...history,messages:[...history.messages,{role:"user",turnId:"1",clientMessageId:"ao-team-dm-mixed",text:"secret"} as Snapshot["messages"][number]]};
		expect(continuityText("Read-only",source,mixed,"p","m",true)).toBe("Read-only");
		const batched={...history,batchedDeliveries:[{turnId:"1",deliveredWithTurnId:"other"}]};
		expect(continuityText("Read-only",source,batched,"p","m",true)).toBe("Read-only");
	});

	it("chooses the actual latest completed same-channel exchange, not an empty newer runtime",()=>{
		const empty={...source,id:"empty",harness:"agy",updatedAt:"2026-12-30T10:00:00Z"};
		const emptyHistory={...history,sessionId:"empty",messages:[],turns:[]};
		const histories=new Map([[source.id,history],[empty.id,emptyHistory]]);
		expect(latestContinuitySource([empty,source],histories,"p","m",true)?.session.id).toBe("s");
		expect(continuityText("Read-only",empty,emptyHistory,"p","m",true)).toBe("Read-only");
		expect(latestContinuitySource([empty,{...source,projectId:"other"}],histories,"p","m",true)).toBeUndefined();
	});
	it("rejects foreign, cloud, queued and running sources",()=>{
		for(const s of [{...source,projectId:"other"},{...source,teamMemberId:"other"},{...source,cloudOrigin:{}} as Session]) expect(()=>continuityText("Read-only",s,history,"p","m",true)).toThrow();
		for(const state of ["queued","running"] as const) expect(()=>continuityText("Read-only",source,{...history,turns:[{...history.turns[0],state}]},"p","m",true)).toThrow();
	});
	it("bounds UTF-8 bytes without truncating the new request",()=>{
		const request="🧪".repeat(3800);
		const wire=continuityText(request,source,history,"p","m",true);
		expect(originalTeamText(wire)).toBe(request);
		expect(new TextEncoder().encode(wire).length).toBeLessThanOrEqual(16384);
	});
	it("uses only advertised eligible providers, preserves locks and prefers continuity absent meaningful quota improvement",()=>{
		expect(chooseHandoffAccount([codex,claude,agy],{},"Hi",catalogs,codex)?.id).toBe("a");
		expect(chooseHandoffAccount([codex,claude],{effort:"high"},"Review",catalogs,codex)?.id).toBe("c");
		expect(chooseHandoffAccount([codex,claude],{provider:"codex"},"Hi",catalogs,codex)?.id).toBe("c");
		const close=account("close","codex",10);
		expect(chooseHandoffAccount([close,claude],{},"Hi",catalogs,close)?.id).toBe("close");
		const paid=account("paid","claude",0,{kind:"api_key"});
		expect(chooseHandoffAccount([paid,agy],{},"Hi",catalogs)).toBeUndefined();
	});
});

it("sends only a completed same-member API receipt reference for group handoff",()=>{
 const base={id:"one",projectId:"scope",memberId:"m",providerId:"deepseek",status:"completed",createdAt:"2026-12-31T00:00:00Z",text:"API request"+CONTINUITY_MARKER+"nested",response:"API result"};
 const rows=[base,{...base,id:"two",status:"uncertain",response:"uncertain secret"},{...base,id:"three",memberId:"other",response:"other member"},{...base,id:"four",providerId:"other",createdAt:"2026-12-30T00:00:00Z",response:"other provider"}];
 expect(latestAPIContinuity(rows,"m")?.id).toBe("one");
 expect(()=>latestAPIContinuity([...rows,{...base,projectId:"other"}],"m")).toThrow();
 const wire=apiContinuityText("Read-only",rows,"m",true);
 expect(JSON.parse(wire.split(CONTINUITY_MARKER)[1])).toEqual({sourceReceipt:"one",sourceProvider:"deepseek",channel:"group"});
 expect(apiContinuityText("Read-only",rows,"m",false)).toBe("Read-only");
 expect(continuityText("🧪".repeat(1900),source,history,"p","m",true,8000).length).toBeGreaterThan(0);
 expect(new TextEncoder().encode(continuityText("🧪".repeat(1900),source,history,"p","m",true,8000)).length).toBeLessThanOrEqual(8000);
});

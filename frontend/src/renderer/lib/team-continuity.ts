import type { components } from "../../api/schema";
import { chooseExecutionAccount, policyProvider, resolveExecutionRoute, type ExecutionPolicy } from "./execution-routing";
import { subscriptionAccount, type TeamProvider } from "./workforce-routing";
import type { NativeTeamModel } from "./team-routing";

type Session = components["schemas"]["ControllersSessionView"];
type Snapshot = components["schemas"]["ConversationSnapshotResponse"];
type Account = components["schemas"]["AgentAccountResponse"];
export const CONTINUITY_MARKER = "\n\n[AO continuity context v1]\n";
export const originalTeamText = (text: string) => text.split(CONTINUITY_MARKER, 1)[0];
const bytes = (text: string) => new TextEncoder().encode(text).length;
export const handoffRequested = (text: string) => /\b(?:read-only|do not (?:modify|edit|change|write) (?:any )?files)\b/i.test(text);
export function localTeamSession(s: Session, project: string, member: string) {
	return s.projectId === project && s.teamMemberId === member && s.mode === "chat" && !s.cloudOrigin &&
		!s.isTerminated && !s.hibernatedAt && s.provisionState !== "failed" && s.provisionState !== "provisioning";
}
export function idleForHandoff(snapshot: Snapshot, sessionId: string) {
	return snapshot.sessionId === sessionId && ["ready","stopped"].includes(snapshot.controller) &&
		!snapshot.turns.some(t => t.state === "queued" || t.state === "running");
}
function completedChannelExchanges(history: Snapshot, group: boolean) {
	const prefix = group ? "ao-team-group-" : "ao-team-dm-";
	const batched = new Set((history.batchedDeliveries ?? []).flatMap(b=>[b.turnId,b.deliveredWithTurnId]));
	const completed = history.turns.filter(t=>t.state==="completed"&&!t.rolledBack&&!batched.has(t.id));
	return completed.flatMap(turn=>{
		const messages=history.messages.filter(m=>m.turnId===turn.id);
		const users=messages.filter(m=>m.role==="user");
		const user=users[0];
		if(messages.some(m=>m.streaming)||users.length!==1||!user.clientMessageId?.startsWith(prefix)||
			user.clientMessageId.startsWith("ao-team-group-workflow-")||user.clientMessageId.startsWith("ao-team-group-readonly-")) return [];
		const replies=messages.filter(m=>m.role==="assistant");
		return replies.some(m=>m.text?.trim()) ? [{at:turn.completedAt??replies.at(-1)?.createdAt??user.createdAt??""}] : [];
	}).sort((a,b)=>a.at.localeCompare(b.at));
}

export function latestContinuitySource(sessions: Session[], histories: Map<string,Snapshot>, project: string, member: string, group: boolean) {
	return sessions.flatMap(session=>{
		const history=histories.get(session.id);
		if(!localTeamSession(session,project,member)||history?.sessionId!==session.id) return [];
		const exchange=completedChannelExchanges(history,group).at(-1);
		return exchange ? [{session,history,at:exchange.at}] : [];
	}).sort((a,b)=>b.at.localeCompare(a.at)||a.session.id.localeCompare(b.session.id))[0];
}

export function continuityText(text: string, source: Session, history: Snapshot, project: string, member: string, group: boolean, maximum=16384) {
	if (!localTeamSession(source,project,member) || !idleForHandoff(history,source.id)) throw new Error("Source conversation is not idle or does not belong to this project and agent.");
	if (!completedChannelExchanges(history,group).length) return text;
	return continuityReference(text, {sourceSession:source.id, sourceHarness:source.harness, channel:group?"group":"direct"}, maximum);
}

type APIReceipt = { id:string; projectId:string; memberId:string; providerId:string; status:string; response:string; text:string; createdAt:string };

export function latestAPIContinuity(receipts: APIReceipt[], member: string) {
    if(new Set(receipts.map(r=>r.projectId)).size>1) throw new Error("Receipt history spans multiple projects.");
    return receipts.filter(r=>r.memberId===member && r.status==="completed" && Boolean(r.response.trim()) && !/^\/repo(?:\s|$)/.test(r.text))
        .sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)||b.id.localeCompare(a.id))[0];
}

export function apiContinuityText(text: string, receipts: APIReceipt[], member: string, group: boolean) {
    if(!group) return text;
    const source=latestAPIContinuity(receipts,member);
    if(!source) return text;
    return continuityReference(text,{sourceReceipt:source.id,sourceProvider:source.providerId,channel:"group"},16384);
}

function continuityReference(text: string, source: {sourceSession?:string;sourceHarness?:string;sourceReceipt?:string;sourceProvider?:string;channel:string}, maximum: number) {
    const wire=text+CONTINUITY_MARKER+JSON.stringify(source);
    if(bytes(wire)>maximum) throw new Error("Request is too large for a bounded continuity handoff.");
    return wire;
}

const headroom = (a: Account) => a.limits?.windows?.length ? 100-Math.max(...a.limits.windows.map(w=>w.resetsAt&&Date.parse(w.resetsAt)<=Date.now()?0:w.usedPercent)) : -1;
/** Route across providers only when advertised capabilities and quota justify it.
 * Unknown quota is not a reason to abandon a compatible current session. */
export function chooseHandoffAccount(accounts: Account[], policy: ExecutionPolicy, text: string, catalogs: Map<TeamProvider,NativeTeamModel[]>, current?: Account, explicitProvider?: TeamProvider, accountId?: string) {
	const locked=policyProvider(policy);
	const compatible=accounts.filter(a=>{
		if(!subscriptionAccount(a)) return false;
		const provider=a.provider as TeamProvider;
		try { resolveExecutionRoute(text,provider,catalogs.get(provider)??[],{},policy); return true; } catch { return false; }
	});
	const best=chooseExecutionAccount(compatible,policy,explicitProvider,accountId);
	if(!current || explicitProvider || accountId) return best;
	const existing=compatible.find(a=>a.id===current.id);
	if(!existing) return best;
	if(locked) return existing;
	if(!best || headroom(best)<0 || headroom(existing)<0 || headroom(best)-headroom(existing)<20) return existing;
	return best;
}

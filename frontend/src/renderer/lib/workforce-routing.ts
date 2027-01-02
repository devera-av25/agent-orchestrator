import type { components } from "../../api/schema";
export type WorkforceMember = NonNullable<NonNullable<components["schemas"]["Project"]["config"]>["teamMembers"]>[number];
export type Candidate = { member: WorkforceMember; sessionId?: string };

// Local classification never forwards prompts to a provider. More specific
// roles win over broad engineering roles; ties require an explicit choice.
const specialties: [string, RegExp][] = [
	["Security Engineer", /\b(security|vulnerabilit\w*|authentication|authorization|secrets|csp)\b/i],
	["Database Engineer", /\b(database|sqlite|sql|schema migration|indexing|postgres)\b/i],
	["Mobile Developer", /\b(android|ios|expo|react native|mobile)\b/i],
	["Frontend Developer", /\b(frontend|react|typescript|css|component|webview)\b/i],
	["Backend Developer", /\b(backend|rust|golang|server|api endpoint|daemon)\b/i],
	["DevOps Engineer", /\b(deploy|ci\/cd|docker|kubernetes|build pipeline|release pipeline)\b/i],
	["Performance Engineer", /\b(performance|profiling|latency|memory leak|optimi[sz]ation)\b/i],
	["UI/UX Designer", /\b(ui\/ux|ux|wireframe|visual design|layout|usability)\b/i],
	["Game Designer", /\b(game design|gameplay|combat balance|game economy)\b/i],
	["Graphics Engineer", /\b(shader|rendering engine|sprite|animation|graphics|vfx)\b/i],
	["Media Engineer", /\b(ffmpeg|video processing|audio processing|transcoding|codec)\b/i],
	["AI/ML Engineer", /\b(machine learning|rag|embedding|llm|model training|inference)\b/i],
	["Researcher", /\b(research|compare|investigate alternatives)\b/i],
	["Technical Writer", /\b(documentation|readme|technical writing|user guide)\b/i],
	["Code Reviewer", /\b(code review|review (?:the |this )?(?:code|diff|pull request))\b/i],
	["QA Engineer", /\b(test|tests|testing|regression|qa|acceptance criteria|reproduce)\b/i],
	["Architect", /\b(architecture|architectural|design pattern|system design|technical debt)\b/i],
	["Tech Lead", /\b(roadmap|coordinate|milestone|prioriti[sz]e|technical strategy)\b/i],
	["Developer", /\b(implement|fix|bug|code|develop|refactor|feature|add|change)\b/i],
];

export function recommendRecipient(draft: string, candidates: Candidate[], previous?: string): Candidate | undefined {
	const text = draft.trim();
	if (!text) return;
	// An explicit full mention anywhere is authoritative; multiple mentions
	// are ambiguous rather than a broadcast.
	const mentions = candidates.filter(c => {
  const escaped=c.member.name.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
  return new RegExp("(?:^|\\s)@"+escaped+"(?=$|[\\s.,:;!?])","iu").test(text);
 }).filter(c => !candidates.some(other => other !== c && other.member.name.toLowerCase().startsWith(c.member.name.toLowerCase()+" ") && text.toLowerCase().includes("@"+other.member.name.toLowerCase())));
	if (mentions.length === 1 && (text.match(/(?:^|\s)@\S/g)??[]).length===1) return mentions[0];
	if (mentions.length || /@\S/.test(text)) return;
	if (/^(?:continue|go ahead|proceed|yes|no|thanks|what about|can you explain|tell me more|do that)\b/i.test(text)) {
		const prior = candidates.find(c => c.sessionId === previous);
		if (prior) return prior;
	}
	const matches = specialties.filter(([, pattern]) => pattern.test(text));
	const specific = matches.filter(([role]) => !["Developer", "Tech Lead"].includes(role));
	const chosen = specific.length ? specific : matches;
	if (chosen.length !== 1) return;
	const [role] = chosen[0];
	const matching = candidates.filter(c => c.member.name.toLowerCase() === ("AI " + role).toLowerCase() || c.member.role.toLowerCase() === role.toLowerCase());
	// Existing project identities are preferred over global templates.
	return uniquePreferred(matching);
}

function uniquePreferred(matches: Candidate[]): Candidate | undefined {
 const active = matches.filter(c=>Boolean(c.sessionId));
 return active.length===1 ? active[0] : active.length===0 && matches.length===1 ? matches[0] : undefined;
}

export type TeamProvider = "codex" | "claude" | "agy";
export function teamProviderForHarness(harness: string | undefined): TeamProvider | undefined {
	return harness === "codex" ? "codex" : harness === "claude-code" ? "claude" : harness === "agy" ? "agy" : undefined;
}
export function teamHarnessForProvider(provider: TeamProvider): "codex" | "claude-code" | "agy" { return provider === "claude" ? "claude-code" : provider; }

export function subscriptionAccount(account: components["schemas"]["AgentAccountResponse"]): boolean {
	return (account.provider === "codex" || account.provider === "claude" || account.provider === "agy") && account.kind === "subscription" && account.loggedIn && account.signedIn && !account.problem && !account.problemKind && !account.limits?.extraUsage?.enabled && !account.limits?.windows?.some(w => w.usedPercent >= 100 && (!w.resetsAt || Date.parse(w.resetsAt) > Date.now()));
}

export function nativeSubscription(snapshot: components["schemas"]["ConversationSnapshotResponse"]): boolean {
	return snapshot.account?.authenticationState === "authenticated" &&
		["chatgpt", "chatgptAuthTokens"].includes(snapshot.account.authMode ?? "") && !snapshot.account.reauthRequiredAt;
}


/** A blank native conversation cannot have a completed authentication turn.
 * Accept the daemon's exact signed-in subscription binding in that case,
 * but never override explicit provider reauthentication or API-key evidence. */
export function subscriptionBindingAllowed(snapshot: components["schemas"]["ConversationSnapshotResponse"], bound: string | undefined, accounts: components["schemas"]["AgentAccountResponse"][], provider: TeamProvider = "codex"): boolean {
	const state = snapshot.account;
	if (state?.authenticationState === "required" || state?.reauthRequiredAt || (state?.authMode && (provider === "codex" ? !["chatgpt", "chatgptAuthTokens"].includes(state.authMode) : /api.?key|metered/i.test(state.authMode)))) return false;
	return Boolean(bound && accounts.some(a=>a.id===bound && a.provider===provider && subscriptionAccount(a)));
}

export function recommendWorkflowParticipants(candidates: Candidate[]) {
 const used = new Set<string>();
 const pick = (pattern: RegExp) => {
  const matches = candidates.filter(c => c.sessionId && !used.has(c.member.id) && pattern.test(c.member.name + " " + c.member.role));
  if (matches.length !== 1) return "";
  used.add(matches[0].member.id);
  return matches[0].sessionId ?? "";
 };
 return {architect: pick(/architect/i), developer: pick(/developer|software engineer/i), reviewer: pick(/qa|quality assurance|reviewer/i)};
}

/** Stage roles are flexible; keep the existing bounded three-turn protocol. */
export function recommendWorkflowTeam(goal: string, candidates: Candidate[], implement = false) {
	const used = new Set<string>();
	const pick = (roles: string[]) => {
		for (const role of roles) {
			const matches = candidates.filter(c => !used.has(c.member.id) &&
				(c.member.name.toLowerCase() === ("AI " + role).toLowerCase() ||
				c.member.name.toLowerCase() === role.toLowerCase() ||
				c.member.role.toLowerCase() === role.toLowerCase()));
			if (!matches.length) continue;
			const candidate = uniquePreferred(matches);
   if (!candidate) return "";
			used.add(candidate.member.id);
			return candidate.sessionId ?? "member:" + candidate.member.id;
		}
		return "";
	};
	const specialist = specialties.filter(([role, pattern]) =>
		!["Architect", "Developer", "Tech Lead", "QA Engineer", "Code Reviewer"].includes(role) && pattern.test(goal)).map(([role]) => role);
	return [
		pick(implement ? ["Architect","Tech Lead",...specialist] : [...specialist.filter(role => /Designer|Researcher/.test(role)), ...specialist, "Architect", "Tech Lead"]),
		pick([...specialist.filter(role => /Engineer|Developer/.test(role)), "Developer", "Backend Developer", "Frontend Developer"]),
		pick(["QA Engineer", "Code Reviewer"]),
	] as const;
}

export function collaborationRecommended(goal: string): boolean {
 if (!goal.trim() || /@\S/.test(goal)) return false;
 const matches = specialties.filter(([role, pattern]) => !["Developer","Tech Lead","QA Engineer","Code Reviewer","Architect"].includes(role) && pattern.test(goal));
 return matches.length > 1 || /\b(collaborat\w*|multiple agents|team (?:review|plan|work)|cross.functional|independent review)\b/i.test(goal)
  || (/\b(implement|fix|refactor|design|review)\b/i.test(goal) && /\b(tests?|regression|qa|security review|acceptance criteria)\b/i.test(goal));
}

export function recommendCollaborationTeam(goal: string, candidates: Candidate[], implement = false): string[] {
 const used = new Set<string>();
 const pick = (roles: string[]) => {
  for (const role of roles) {
   const matches = candidates.filter(c => !used.has(c.member.id) &&
    [c.member.name.toLowerCase(),c.member.role.toLowerCase()].some(name=>name===role.toLowerCase()||name===("AI "+role).toLowerCase()));
   const candidate = uniquePreferred(matches);
   if (matches.length && !candidate) return "";
   if (candidate) {
    used.add(candidate.member.id);
    return candidate.sessionId ?? "member:"+candidate.member.id;
   }
  }
  return "";
 };
 const roles = specialties.filter(([role, pattern])=>!["Developer","QA Engineer","Code Reviewer","Tech Lead","Architect"].includes(role)&&pattern.test(goal)).map(([role])=>role);
 const team = [pick(implement ? ["Architect","Tech Lead","Developer"] : [...roles,"Architect","Tech Lead","Developer"])];
 if (implement) team.push(pick([...roles.filter(role=>/Engineer|Developer/.test(role)),"Developer","Backend Developer","Frontend Developer"]));
 for (const role of roles) {
  if(team.length>=5) break;
  const choice=pick([role]);
  if(choice) team.push(choice);
 }
 if(!roles.length && !implement && collaborationRecommended(goal)) {
  const choice=pick(["Developer","Architect","Tech Lead"]);
  if(choice) team.push(choice);
 }
 team.push(pick(["QA Engineer","Code Reviewer","Architect","Tech Lead"]));
 return team;
}

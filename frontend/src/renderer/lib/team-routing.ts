import type { components } from "../../api/schema";

export type NativeTeamModel = components["schemas"]["ConversationModelResponse"];
export type TeamSettings = components["schemas"]["ConversationTurnSettingsPayload"];
export type TaskComplexity = "simple" | "standard" | "complex";

export function classifyTeamTask(text: string): TaskComplexity {
	const prompt = text.trim();
	if (prompt.length > 1200 || /\b(security|auth(?:entication|orization)?|migration|architecture|concurrency|race condition|data loss|production|refactor|regression|implement|debug|investigate|audit|review|test|fix|modify|delete|write|deploy|commit|push)\b/i.test(prompt)) return "complex";
	if (prompt.length <= 320 && /^(?:please\s+)?(?:say|list|summari[sz]e|identify|describe|what is|what are|where is|tell me|acknowledge|hello|hi)\b/i.test(prompt)) return "simple";
	return "standard";
}

export function suggestTeamRoute(text: string, models: NativeTeamModel[], settings: TeamSettings, simpleModel?: string) {
	const complexity = classifyTeamTask(text);
	const current = models.find(m => m.id === settings.model) ?? (!settings.model || settings.model === "default" ? models.find(m => m.default) : undefined);
	const model = (complexity === "simple" && simpleModel ? models.find(m => m.id === simpleModel) : undefined) ?? current;
	if (!model) return undefined;
	const order = complexity === "simple" ? ["low", "minimal", "medium", "high", "xhigh"] : complexity === "complex" ? ["high", "xhigh", "medium"] : ["medium", "high"];
	const effort = order.find(e => model.efforts?.includes(e));
	if (!effort) return undefined;
	return { model: model.id, effort, complexity };
}

export function routeSettingsMatch(a: TeamSettings, b: TeamSettings): boolean {
	return (a.model ?? "") === (b.model ?? "") && (a.reasoningEffort ?? "") === (b.reasoningEffort ?? "") &&
		a.approvalMode === b.approvalMode && Boolean(a.fastMode) === Boolean(b.fastMode) &&
		Boolean(a.planMode) === Boolean(b.planMode) && (a.autoCompactWindow ?? "") === (b.autoCompactWindow ?? "");
}

export function safeTeamSettings(settings: TeamSettings): boolean {
	return settings.approvalMode === "accept-edits" && !settings.fastMode && !settings.planMode;
}

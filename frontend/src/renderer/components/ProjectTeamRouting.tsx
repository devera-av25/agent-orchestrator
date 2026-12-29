import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useSettings } from "../hooks/useSettings";
import { apiClient, apiErrorMessage } from "../lib/api-client";
import { routeSettingsMatch, safeTeamSettings, suggestTeamRoute, type TeamSettings } from "../lib/team-routing";
import { Button } from "./ui/button";

export function ProjectTeamRouting({ sessionId, harness = "codex", settings, draft, pending, setPending, refresh }: {
	sessionId: string;
 harness?: string;
	settings: TeamSettings;
	draft: string;
	pending: boolean;
	setPending: (value: boolean) => void;
	refresh: () => Promise<void>;
}) {
	const { t } = useTranslation();
	const client = useQueryClient();
	const [manual, setManual] = useState(false);
	const [simpleModel, setSimpleModel] = useState("");
	const [model, setModel] = useState("");
	const [effort, setEffort] = useState("");
	const [notice, setNotice] = useState("");
	const preferences = useSettings();
	const catalog = useQuery({
		queryKey: ["team-live-models", sessionId],
		queryFn: async () => {
			const { data, error } = await apiClient.GET("/api/v1/sessions/{sessionId}/conversation/models", { params: { path: { sessionId } } });
			if (error || !data) throw new Error(apiErrorMessage(error, t("team.routeUnavailable")));
			return data;
		},
		retry: false,
	});
	const disabledModels = preferences.settings?.harnessDefaults?.[harness as "codex" | "claude-code" | "agy"]?.disabledModels ?? [];
	const models = (catalog.data?.models ?? []).filter(m => m.id && m.id !== "default" && !disabledModels.includes(m.id));
	const recommended = suggestTeamRoute(draft, models, settings, simpleModel);
	const candidateModel = manual ? model : recommended?.model;
	const candidateEffort = manual ? effort : recommended?.effort;
	const selected = models.find(m => m.id === candidateModel);
	const ready = Boolean(preferences.settings && !preferences.error && !catalog.isError && catalog.data && routeSettingsMatch(catalog.data.selected, settings) && safeTeamSettings(settings));
	const valid = ready && Boolean(selected && (selected.efforts?.length ? selected.efforts.includes(candidateEffort ?? "") : manual && !candidateEffort));
	const apply = async () => {
		if (!valid || pending || !candidateModel || candidateEffort === undefined) return;
		setPending(true); setNotice("");
		try {
			const path = { sessionId };
			const { data: fresh, error: readError } = await apiClient.GET("/api/v1/sessions/{sessionId}/conversation", { params: { path, query: { limit: 1 } } });
			if (readError || !fresh || fresh.sessionId !== sessionId || fresh.controller !== "ready" || !safeTeamSettings(fresh.settings) || !routeSettingsMatch(fresh.settings, settings)) throw new Error(t("team.routeChanged"));
			const { data: latest, error: modelsError } = await apiClient.GET("/api/v1/sessions/{sessionId}/conversation/models", { params: { path } });
			if (modelsError || !latest || !routeSettingsMatch(latest.selected, fresh.settings) || !latest.models.some(m => m.id === candidateModel && (m.efforts?.length ? m.efforts.includes(candidateEffort) : !candidateEffort))) throw new Error(t("team.routeChanged"));
			const { data, error } = await apiClient.PATCH("/api/v1/sessions/{sessionId}/conversation/settings", { params: { path }, body: { model: candidateModel, reasoningEffort: candidateEffort, autoCompactWindow: fresh.settings.autoCompactWindow, fastMode: false, planMode: false } });
			if (error || !data || data.model !== candidateModel || (data.reasoningEffort ?? "") !== candidateEffort || !safeTeamSettings(data)) throw new Error(apiErrorMessage(error, t("team.routeChanged")));
			setNotice(t("team.routeApplied"));
		} catch (error) { setNotice(apiErrorMessage(error, t("team.routeUnavailable"))); }
		finally {
			try { await Promise.all([refresh(), catalog.refetch(), client.invalidateQueries({ queryKey: ["conversation", sessionId] }), client.invalidateQueries({ queryKey: ["conversation-models", sessionId] })]); }
			finally { setPending(false); }
		}
	};
	return <section className="space-y-2 rounded-md border p-3" aria-label={t("team.routeTitle")}>
		<p className="text-xs text-muted-foreground">{t("team.routeHelp")}</p>
		<p className="text-sm">{t("team.routeCurrent", { model: settings.model || t("team.useDefaults"), effort: settings.reasoningEffort || t("team.useDefaults") })}</p>
		{catalog.isPending ? <p className="text-sm">{t("team.chatLoading")}</p> : !ready ? <p role="status" className="text-sm text-muted-foreground">{t("team.routeUnavailable")}</p> : <>
			<div className="flex gap-2"><Button size="sm" variant={!manual ? "secondary" : "quiet"} aria-pressed={!manual} disabled={pending} onClick={() => setManual(false)}>{t("team.routeRecommend")}</Button><Button size="sm" variant={manual ? "secondary" : "quiet"} aria-pressed={manual} disabled={pending} onClick={() => { setManual(true); setModel(recommended?.model ?? settings.model ?? ""); setEffort(recommended?.effort ?? settings.reasoningEffort ?? ""); }}>{t("team.routeManual")}</Button></div>
			{manual ? <div className="grid grid-cols-2 gap-2">
				<label className="flex min-w-0 flex-col gap-1 text-sm">{t("team.routeModel")}<select disabled={pending} className="rounded-md border bg-background p-2" value={model} onChange={e => { setModel(e.target.value); setEffort(""); }}><option value="">{t("team.routeChoose")}</option>{models.map(m => <option key={m.id} value={m.id}>{m.displayName || m.id}</option>)}</select></label>
				<label className="flex min-w-0 flex-col gap-1 text-sm">{t("team.routeEffort")}<select disabled={pending || !selected?.efforts?.length} className="rounded-md border bg-background p-2" value={effort} onChange={e => setEffort(e.target.value)}><option value="">{t("team.routeChoose")}</option>{(selected?.efforts ?? []).map(e => <option key={e} value={e}>{e}</option>)}</select></label>
			</div> : <>
				<label className="flex flex-col gap-1 text-sm">{t("team.routeSimpleModel")}<select disabled={pending} className="rounded-md border bg-background p-2" value={simpleModel} onChange={e => setSimpleModel(e.target.value)}><option value="">{t("team.routeKeepModel")}</option>{models.map(m => <option key={m.id} value={m.id}>{m.displayName || m.id}</option>)}</select></label>
				<p className="text-sm">{recommended && draft.trim() ? t("team.routeSuggestion", { model: selected?.displayName || recommended.model, effort: recommended.effort, complexity: t(recommended.complexity === "simple" ? "team.routeComplexity.simple" : recommended.complexity === "complex" ? "team.routeComplexity.complex" : "team.routeComplexity.standard") }) : t("team.routeNoSuggestion")}</p>
			</>}
			<Button size="sm" variant="secondary" disabled={pending || !valid || (!manual && !draft.trim()) || (settings.model === candidateModel && settings.reasoningEffort === candidateEffort)} onClick={() => void apply()}>{t("team.routeApply")}</Button>
		</>}
		{notice ? <p role="status" className="text-sm">{notice}</p> : null}
	</section>;
}

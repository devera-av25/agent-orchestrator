import { useTranslation } from "react-i18next";
import { useNavigate } from "@tanstack/react-router";
import type { components } from "../../api/schema";
import { useUsageReport } from "../hooks/useUsageReport";
import { formatUsd } from "../lib/usage-format";
import { groupRecordedUsage, totalsOf, type UsageReportSession } from "../lib/usage-report";
import type { UseQueryResult } from "@tanstack/react-query";
import { ProjectAPIUsage } from "./ProjectAPIUsage";
import { Button } from "./ui/button";

type Project = components["schemas"]["Project"];
type Session = components["schemas"]["ControllersSessionView"];

export function ProjectTeamUsage({ project, sessions, apiHistory, providers }: {
	project: Project;
	sessions: Session[];
	apiHistory: UseQueryResult<components["schemas"]["ApiprovidersHistory"]>;
	providers: components["schemas"]["ApiprovidersProvider"][];
}) {
	const { t, i18n } = useTranslation();
	const navigate = useNavigate();
	const report = useUsageReport(7, 0, project.id);
	const data = report.isSuccess && !report.isPlaceholderData ? groupRecordedUsage(report.data, project.id, sessions) : undefined;
	const totals = data ? totalsOf(report.data!.rows) : undefined;
	const cacheInput = totals ? totals.tokens.input + totals.tokens.cacheRead + totals.tokens.cacheWrite : 0;
	const locale = i18n.language;
	const tokens = (count: number) => new Intl.NumberFormat(locale).format(count);
	const entries = (rows: UsageReportSession[]) => <ul className="space-y-1">{rows.map((row) => <li key={row.sessionId} className="flex flex-wrap justify-between gap-2 text-sm"><span>{row.title || row.sessionId}</span><span className="text-muted-foreground">{t("team.usageTokens", { value: tokens(row.tokens) })}</span></li>)}</ul>;
	return <section aria-label={t("team.usageTitle")} className="space-y-3">
		<div className="flex flex-wrap items-center justify-between gap-2">
			<h2 className="text-subtitle font-medium">{t("team.usageTitle")}</h2>
			<Button variant="quiet" size="sm" disabled={report.isFetching || apiHistory.isFetching} onClick={() => { void report.refetch(); void apiHistory.refetch(); }}>{t("usage.refresh")}</Button>
		</div>
		<h3 className="text-subtitle font-medium">{t("team.nativeUsageTitle")}</h3>
		<p className="text-sm text-muted-foreground">{t("team.usageWindow")}</p>
		{report.isError ? <p role="alert" className="text-sm text-destructive">{t("team.usageUnavailable")}</p> : null}
		{!data && !report.isError ? <p className="text-sm text-muted-foreground">{t("team.chatLoading")}</p> : null}
		{data ? <>
			<div className="space-y-1 border-b pb-3">
				<p className="text-heading font-medium">{data.events ? t("team.usageTokens", { value: tokens(data.tokens) }) : t("team.usageNoData")}</p>
				<p className="text-sm text-muted-foreground">{t("team.usageEstimate", { amount: data.pricedEvents ? formatUsd(data.costNanos, locale) : t("team.usageUnknown") })}</p>
				{totals && data.events ? <div className="grid grid-cols-2 gap-3 py-2">
					{([[t("usage.totals.uncachedInput"), totals.tokens.input], [t("usage.totals.cachedInput"), totals.tokens.cacheRead], [t("usage.type.cacheWrite"), totals.tokens.cacheWrite], [t("usage.totals.output"), totals.tokens.output]] as const).map(([label, count]) => <div key={label}><p className="text-xs text-muted-foreground">{label}</p><p className="text-subtitle font-medium tabular-nums">{tokens(count)}</p></div>)}
					<div><p className="text-xs text-muted-foreground">{t("usage.column.cacheHit")}</p><p className="text-subtitle font-medium">{cacheInput ? new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(totals.tokens.cacheRead / cacheInput) : t("team.usageUnknown")}</p></div>
					<div><p className="text-xs text-muted-foreground">{t("usage.totals.cacheSavings")}</p><p className="text-subtitle font-medium">{data.pricedEvents ? formatUsd(totals.cacheSavingsNanos, locale) : t("team.usageUnknown")}</p></div>
				</div> : null}
				{data.pricedEvents < data.events ? <p className="text-xs text-muted-foreground">{t("team.usagePartial")}</p> : null}
			</div>
			{(project.config?.teamMembers ?? []).map((member) => {
				const rows = data.byMember.get(member.id) ?? [];
				const count = rows.reduce((sum, row) => sum + row.tokens, 0);
				return <div key={member.id} className="space-y-1 border-b pb-3"><div className="flex justify-between gap-2"><span className="text-sm font-medium">{member.name}</span><span className="text-sm">{rows.length ? t("team.usageTokens", { value: tokens(count) }) : t("team.usageNoData")}</span></div>{data.tokens > 0 && rows.length ? <p className="text-xs text-muted-foreground">{t("team.usageShare", { share: new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(count / data.tokens) })}</p> : null}{entries(rows)}</div>;
			})}
			{data.unmapped.length ? <div className="space-y-1"><p className="text-sm font-medium">{t("team.usageUnassigned")}</p>{entries(data.unmapped)}</div> : null}
		</> : null}
		<p className="text-xs text-muted-foreground">{t("team.usageDisclaimer")}</p>
		<p className="text-xs text-muted-foreground">{t("team.usageOptimization")}</p>
		<ProjectAPIUsage usage={apiHistory.data?.usage} members={project.config?.teamMembers ?? []} providers={providers} failed={apiHistory.isError} loading={apiHistory.isFetching} />
		<div className="flex flex-wrap gap-2"><Button variant="secondary" size="sm" onClick={() => void navigate({ to: "/usage", search: { scope: "local", view: "limits" } })}>{t("team.usageLimits")}</Button><Button variant="quiet" size="sm" onClick={() => void navigate({ to: "/usage", search: { scope: "local", view: "spend" } })}>{t("team.usageDetails")}</Button></div>
	</section>;
}

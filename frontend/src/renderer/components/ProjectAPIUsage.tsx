import { useTranslation } from "react-i18next";
import type { components } from "../../api/schema";
import { groupDirectAPIUsage } from "../lib/usage-report";

type Summary = components["schemas"]["ApiprovidersUsageSummary"];
type Totals = components["schemas"]["ApiprovidersUsageTotals"];
type Member = NonNullable<NonNullable<components["schemas"]["Project"]["config"]>["teamMembers"]>[number];
type Provider = components["schemas"]["ApiprovidersProvider"];

export function ProjectAPIUsage({ usage, members, providers, failed, loading }: {
	usage?: Summary;
	members: Member[];
	providers: Provider[];
	failed: boolean;
	loading: boolean;
}) {
	const { t, i18n } = useTranslation();
	const count = (value: number) => new Intl.NumberFormat(i18n.language).format(value);
	const money = (micros: number) => new Intl.NumberFormat(i18n.language, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(micros / 1_000_000);
	const knownTokens = (totals: Totals) => totals.inputTokens + totals.outputTokens > 0;
	const tokens = (totals: Totals) => knownTokens(totals) ? t("team.usageTokens", { value: count(totals.inputTokens + totals.outputTokens) }) : t("team.usageUnknown");
	const estimate = (totals: Totals) => totals.estimatedMicros > 0 ? money(totals.estimatedMicros) : t("team.usageUnknown");
	const reservation = (totals: Totals) => totals.outstandingReservationMicros > 0 || totals.unknownReservationReceipts === 0 ? money(totals.outstandingReservationMicros) : t("team.usageUnknown");
	const memberNames = new Map(members.map(member => [member.id, member.name]));
	const providerNames = new Map(providers.map(provider => [provider.id, provider.name]));
	const providerName = (id: string) => {
		const name = providerNames.get(id);
		return name && providers.filter(provider => provider.name === name).length === 1 ? name : name ? `${name} (${id})` : id || t("team.usageUnknown");
	};
	const breakdown = (totals: Totals) => <>
		<p>{t("team.apiUsageRecordedEstimate", { amount: estimate(totals) })}</p>
		<p>{t("team.apiUsageReservation", { amount: reservation(totals) })}</p>
		{totals.incompleteUsageReceipts > 0 ? <p>{t("team.apiUsageIncomplete", { value: count(totals.incompleteUsageReceipts) })}</p> : null}
		{totals.unknownEstimateReceipts > 0 ? <p>{t("team.apiUsageUnpriced", { value: count(totals.unknownEstimateReceipts) })}</p> : null}
		{totals.unknownReservationReceipts > 0 ? <p>{t("team.apiUsageUnknownReservation", { value: count(totals.unknownReservationReceipts) })}</p> : null}
	</>;
	return <section aria-label={t("team.apiUsageTitle")} className="space-y-2 border-t pt-3">
		<h3 className="text-subtitle font-medium">{t("team.apiUsageTitle")}</h3>
		<p className="text-sm text-muted-foreground">{t("team.apiUsageWindow")}</p>
		{failed || (!loading && !usage) ? <p role="alert" className="text-sm text-destructive">{t("team.apiUsageUnavailable")}</p>
			: !usage ? <p className="text-sm text-muted-foreground">{t("team.chatLoading")}</p>
			: usage.totals.receipts === 0 ? <p className="text-sm text-muted-foreground">{t("team.usageNoData")}</p>
			: <>
				<p className="text-heading font-medium tabular-nums">{tokens(usage.totals)}</p>
				{knownTokens(usage.totals) ? <div className="grid grid-cols-2 gap-3">
					<div><p className="text-xs text-muted-foreground">{t("team.apiUsageInput")}</p><p className="text-sm font-medium tabular-nums">{count(usage.totals.inputTokens)}</p></div>
					<div><p className="text-xs text-muted-foreground">{t("usage.totals.output")}</p><p className="text-sm font-medium tabular-nums">{count(usage.totals.outputTokens)}</p></div>
				</div> : null}
				<div className="space-y-1 text-sm text-muted-foreground">{breakdown(usage.totals)}</div>
				<p className="text-xs text-muted-foreground">{t("team.apiUsageStatus", { completed: count(usage.totals.completedReceipts), pending: count(usage.totals.pendingReceipts), uncertain: count(usage.totals.uncertainReceipts) })}</p>
				<p className="text-xs text-muted-foreground">{t("team.apiUsageDisclaimer")}</p>
				<ul className="divide-y">
					{groupDirectAPIUsage(usage.rows).map(row => <li key={JSON.stringify([row.memberId, row.providerId, row.model])} className="min-w-0 space-y-1 py-2">
						<div className="flex flex-wrap justify-between gap-2 text-sm"><span className="min-w-0 break-words font-medium">{memberNames.get(row.memberId) ?? (row.memberId || t("team.usageUnassigned"))}</span><span className="tabular-nums">{tokens(row.totals)}</span></div>
						<p className="break-words text-xs text-muted-foreground" title={row.providerId}>{providerName(row.providerId)} · {row.model || t("team.usageUnknown")}</p>
						<div className="space-y-1 text-xs text-muted-foreground">{breakdown(row.totals)}</div>
					</li>)}
				</ul>
			</>}
	</section>;
}

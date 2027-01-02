import type { components } from "../../api/schema";

type Totals = components["schemas"]["ApiprovidersUsageTotals"];
type Summary = components["schemas"]["ApiprovidersUsageSummary"];

export function directAPIUsageFixture(memberId: string): Summary {
	const settled: Totals = {
		receipts: 120, completedReceipts: 120, pendingReceipts: 0, uncertainReceipts: 0,
		inputTokens: 9000, outputTokens: 3000, incompleteUsageReceipts: 0,
		estimatedMicros: 1200000, unknownEstimateReceipts: 0,
		outstandingReservationMicros: 0, unknownReservationReceipts: 0,
	};
	const pending: Totals = {
		receipts: 1, completedReceipts: 0, pendingReceipts: 1, uncertainReceipts: 0,
		inputTokens: 0, outputTokens: 0, incompleteUsageReceipts: 1,
		estimatedMicros: 0, unknownEstimateReceipts: 1,
		outstandingReservationMicros: 250000, unknownReservationReceipts: 0,
	};
	const uncertain: Totals = {
		receipts: 1, completedReceipts: 0, pendingReceipts: 0, uncertainReceipts: 1,
		inputTokens: 50, outputTokens: 10, incompleteUsageReceipts: 1,
		estimatedMicros: 0, unknownEstimateReceipts: 1,
		outstandingReservationMicros: 0, unknownReservationReceipts: 1,
	};
	return {
		totals: {
			receipts: 122, completedReceipts: 120, pendingReceipts: 1, uncertainReceipts: 1,
			inputTokens: 9050, outputTokens: 3010, incompleteUsageReceipts: 2,
			estimatedMicros: 1200000, unknownEstimateReceipts: 2,
			outstandingReservationMicros: 250000, unknownReservationReceipts: 1,
		},
		rows: [
			{ day: "2026-11-01", memberId, providerId: "deepseek-account", model: "deepseek-flash", totals: settled },
			{ day: "2027-01-02", memberId, providerId: "deepseek-account", model: "deepseek-flash", totals: pending },
			{ day: "", memberId: "retired-member", providerId: "other-account", model: "other-model", totals: uncertain },
		],
	};
}

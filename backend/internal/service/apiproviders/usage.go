package apiproviders

import (
	"sort"
	"time"
)

type UsageTotals struct {
	Receipts                     int64 `json:"receipts"`
	CompletedReceipts            int64 `json:"completedReceipts"`
	PendingReceipts              int64 `json:"pendingReceipts"`
	UncertainReceipts            int64 `json:"uncertainReceipts"`
	InputTokens                  int64 `json:"inputTokens"`
	OutputTokens                 int64 `json:"outputTokens"`
	IncompleteUsageReceipts      int64 `json:"incompleteUsageReceipts"`
	EstimatedMicros              int64 `json:"estimatedMicros"`
	UnknownEstimateReceipts      int64 `json:"unknownEstimateReceipts"`
	OutstandingReservationMicros int64 `json:"outstandingReservationMicros"`
	UnknownReservationReceipts   int64 `json:"unknownReservationReceipts"`
}

type UsageRow struct {
	Day        string      `json:"day"`
	MemberID   string      `json:"memberId"`
	ProviderID string      `json:"providerId"`
	Model      string      `json:"model"`
	Totals     UsageTotals `json:"totals"`
}

type UsageSummary struct {
	Totals UsageTotals `json:"totals"`
	Rows   []UsageRow  `json:"rows"`
}

func validReportedTokens(in, out int64) bool {
	return in >= 0 && out >= 0 && in <= 40000000 && out <= 40000000 && in+out > 0
}

func (u *UsageTotals) addReceipt(r Receipt) {
	u.Receipts++
	switch r.Status {
	case "completed":
		u.CompletedReceipts++
	case "pending":
		u.PendingReceipts++
	default:
		u.UncertainReceipts++
	}
	reported := validReportedTokens(r.InputTokens, r.OutputTokens)
	if reported {
		u.InputTokens += r.InputTokens
		u.OutputTokens += r.OutputTokens
	}
	if !reported || r.Status != "completed" {
		u.IncompleteUsageReceipts++
	}
	if reported && r.EstimatedMicros > 0 && r.EstimatedMicros <= 1000000000000 {
		u.EstimatedMicros += r.EstimatedMicros
	} else {
		u.UnknownEstimateReceipts++
	}
	if r.Status != "completed" {
		if r.ReservedMicros > 0 && r.ReservedMicros <= 1000000000000 {
			u.OutstandingReservationMicros += r.ReservedMicros
		} else {
			u.UnknownReservationReceipts++
		}
	}
}

func projectUsage(receipts []Receipt) UsageSummary {
	type key struct{ day, member, provider, model string }
	rows := map[key]*UsageRow{}
	result := UsageSummary{Rows: []UsageRow{}}
	for _, r := range receipts {
		day := ""
		if ts, err := time.Parse(time.RFC3339Nano, r.CreatedAt); err == nil {
			day = ts.UTC().Format("2006-01-02")
		}
		k := key{day, r.MemberID, r.ProviderID, r.Model}
		row := rows[k]
		if row == nil {
			row = &UsageRow{Day: k.day, MemberID: k.member, ProviderID: k.provider, Model: k.model}
			rows[k] = row
		}
		row.Totals.addReceipt(r)
		result.Totals.addReceipt(r)
	}
	for _, row := range rows {
		result.Rows = append(result.Rows, *row)
	}
	sort.Slice(result.Rows, func(i, j int) bool {
		a, b := result.Rows[i], result.Rows[j]
		if a.Day != b.Day {
			return a.Day < b.Day
		}
		if a.MemberID != b.MemberID {
			return a.MemberID < b.MemberID
		}
		if a.ProviderID != b.ProviderID {
			return a.ProviderID < b.ProviderID
		}
		return a.Model < b.Model
	})
	return result
}

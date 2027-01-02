package apiproviders

import (
	"context"
	"sort"
	"strings"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/teamidentity"
)

func (s *Store) SetNativeContinuity(reader func(context.Context, string, teamidentity.ContinuityReference) ([]teamidentity.ContinuityExchange, error)) {
	s.nativeContinuity = reader
}

func (s *Store) ReceiptContinuity(project, member string, ref teamidentity.ContinuityReference) ([]teamidentity.ContinuityExchange, error) {
	mu.Lock()
	defer mu.Unlock()
	if ref.Channel != "group" || activeTurns[s.turnScope(project, member)] != "" {
		return nil, teamidentity.ErrContinuity
	}
	st, _, err := s.readDisk()
	if err != nil {
		return nil, teamidentity.ErrContinuity
	}
	var rows []Receipt
	for _, r := range st.Receipts {
		if r.ProjectID != project || r.MemberID != member || r.ProviderID != ref.SourceProvider || r.Status != "completed" || strings.TrimSpace(r.Response) == "" {
			continue
		}
		if grant, e := parseRepoGrant(r.Text); grant != nil || e != nil {
			continue
		}
		rows = append(rows, r)
	}
	sort.SliceStable(rows, func(i, j int) bool {
		a, _ := time.Parse(time.RFC3339Nano, rows[i].CreatedAt)
		b, _ := time.Parse(time.RFC3339Nano, rows[j].CreatedAt)
		if a.Equal(b) {
			return rows[i].ID < rows[j].ID
		}
		return a.Before(b)
	})
	var exchanges []teamidentity.ContinuityExchange
	for _, r := range rows {
		exchanges = append(exchanges, teamidentity.ContinuityExchange{Request: r.Text, Response: r.Response})
		if r.ID == ref.SourceReceipt {
			return exchanges, nil
		}
	}
	return nil, teamidentity.ErrContinuity
}

func (s *Store) SetNativeAdmission(check func(context.Context, string) error) {
	s.nativeAdmission = check
}

func (s *Store) HasActiveTurn(project, member string) bool {
	mu.Lock()
	defer mu.Unlock()
	return activeTurns[s.turnScope(project, member)] != ""
}

package chat

import (
	"context"
	"sort"
	"strings"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/apiproviders"
	"github.com/aoagents/agent-orchestrator/backend/internal/teamidentity"
)

func (s *Service) NativeContinuity(ctx context.Context, project domain.ProjectID, member string, ref teamidentity.ContinuityReference) ([]teamidentity.ContinuityExchange, error) {
	if ref.Channel != "group" && ref.Channel != "direct" {
		return nil, teamidentity.ErrContinuity
	}
	id := domain.SessionID(ref.SourceSession)
	record, found, err := s.sessions.GetSession(ctx, id)
	if err != nil || !found || record.ProjectID != project || string(record.Harness) != ref.SourceHarness || record.Kind != domain.KindWorker || record.Mode != domain.SessionModeChat || !domain.TeamChatHarness(record.Harness) || record.IsTerminated || record.HibernatedAt != nil || record.CloudOrigin != nil || record.ProvisionState.WithDefault() != domain.SessionProvisionReady {
		return nil, teamidentity.ErrContinuity
	}
	bound, err := teamidentity.Read(s.dataDir, project, id, record.CreatedAt)
	if err != nil || bound != member || bound == "" {
		return nil, teamidentity.ErrContinuity
	}
	history, err := s.Snapshot(ctx, id)
	if err != nil || history.SessionID != id || (history.Controller != ports.ChatControllerReady && history.Controller != ports.ChatControllerStopped) {
		return nil, teamidentity.ErrContinuity
	}
	return nativeContinuityExchanges(history, ref.Channel)
}

func nativeContinuityExchanges(history Snapshot, channel string) ([]teamidentity.ContinuityExchange, error) {
	prefix := teamidentity.GroupPrefix
	if channel == "direct" {
		prefix = teamidentity.DirectPrefix
	}
	blocked := map[string]bool{}
	for _, b := range history.BatchedDeliveries {
		blocked[b.TurnID] = true
		blocked[b.DeliveredWithTurnID] = true
	}
	byTurn := map[string][]domain.ConversationMessage{}
	for _, m := range history.Messages {
		byTurn[m.TurnID] = append(byTurn[m.TurnID], m)
	}
	type exchange struct {
		teamidentity.ContinuityExchange
		at time.Time
	}
	var found []exchange
	for _, t := range history.Turns {
		if t.State == domain.TurnStateQueued || t.State == domain.TurnStateRunning {
			return nil, teamidentity.ErrContinuity
		}
		if t.State != domain.TurnStateCompleted || t.RolledBackAt != nil || blocked[t.ID] || t.HandledBySessionID != history.SessionID {
			continue
		}
		var user *domain.ConversationMessage
		var replies []string
		valid := true
		for _, m := range byTurn[t.ID] {
			if m.Streaming {
				valid = false
				break
			}
			switch m.Role {
			case domain.MessageRoleUser:
				if user != nil || m.Origin != domain.MessageOriginHuman || !strings.HasPrefix(m.ClientMessageID, prefix) || !teamidentity.ValidTeamMessage(m.ClientMessageID) || teamidentity.IsWorkflowMessage(m.ClientMessageID) {
					valid = false
					break
				}
				user = &m
			case domain.MessageRoleAssistant:
				replies = append(replies, m.Text)
			}
			if !valid {
				break
			}
		}
		response := strings.Join(replies, "\n")
		if !valid || user == nil || strings.TrimSpace(response) == "" {
			continue
		}
		at := user.CreatedAt
		if t.CompletedAt != nil {
			at = *t.CompletedAt
		}
		found = append(found, exchange{teamidentity.ContinuityExchange{Request: user.Text, Response: response}, at})
	}
	sort.SliceStable(found, func(i, j int) bool { return found[i].at.Before(found[j].at) })
	out := make([]teamidentity.ContinuityExchange, 0, len(found))
	for _, e := range found {
		out = append(out, e.ContinuityExchange)
	}
	if len(out) == 0 {
		return nil, teamidentity.ErrContinuity
	}
	return out, nil
}

func (s *Service) resolveTeamContinuity(ctx context.Context, record domain.SessionRecord, msg ports.ChatUserMessage) (ports.ChatUserMessage, error) {
	task, ref, err := teamidentity.ParseContinuity(msg.Text)
	if err != nil || ref == nil {
		return msg, err
	}
	if teamidentity.IsWorkflowMessage(msg.ClientMessageID) || (ref.Channel == "group") != strings.HasPrefix(msg.ClientMessageID, teamidentity.GroupPrefix) {
		return msg, teamidentity.ErrContinuity
	}
	member, err := teamidentity.Read(s.dataDir, record.ProjectID, record.ID, record.CreatedAt)
	if err != nil || member == "" {
		return msg, teamidentity.ErrContinuity
	}
	var exchanges []teamidentity.ContinuityExchange
	if ref.SourceSession != "" {
		if ref.SourceSession == string(record.ID) {
			return msg, teamidentity.ErrContinuity
		}
		exchanges, err = s.NativeContinuity(ctx, record.ProjectID, member, *ref)
	} else {
		reader, ok := s.sessions.(interface {
			GetProject(context.Context, string) (domain.ProjectRecord, bool, error)
		})
		if !ok {
			return msg, teamidentity.ErrContinuity
		}
		project, found, e := reader.GetProject(ctx, string(record.ProjectID))
		if e != nil || !found || !project.ArchivedAt.IsZero() {
			return msg, teamidentity.ErrContinuity
		}
		exchanges, err = apiproviders.New(s.dataDir).ReceiptContinuity(teamidentity.ProjectScope(project.ID, project.Path), member, *ref)
	}
	if err != nil {
		return msg, teamidentity.ErrContinuity
	}
	hash, err := clientPayloadHash(msg)
	if err != nil {
		return msg, err
	}
	msg.Text, err = teamidentity.AttachContinuity(task, *ref, exchanges, 16384)
	msg.ClientPayloadHash = hash
	return msg, err
}

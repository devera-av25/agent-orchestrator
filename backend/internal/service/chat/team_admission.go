package chat

import (
	"context"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/apiproviders"
	"github.com/aoagents/agent-orchestrator/backend/internal/teamidentity"
)

func (s *Service) teamAdmissionScope(ctx context.Context, record domain.SessionRecord) (string, string, error) {
	member, err := teamidentity.Read(s.dataDir, record.ProjectID, record.ID, record.CreatedAt)
	reader, ok := s.sessions.(interface {
		GetProject(context.Context, string) (domain.ProjectRecord, bool, error)
	})
	if err != nil || member == "" || !ok {
		return "", "", teamidentity.ErrAdmissionUnavailable
	}
	project, found, err := reader.GetProject(ctx, string(record.ProjectID))
	if err != nil || !found || !project.ArchivedAt.IsZero() {
		return "", "", teamidentity.ErrAdmissionUnavailable
	}
	m, found := project.Config.TeamMember(member)
	if !found || m.Archived {
		return "", "", teamidentity.ErrAdmissionUnavailable
	}
	return teamidentity.ProjectScope(project.ID, project.Path), member, nil
}

// Called under the shared team admission gate. The native scheduler remains
// responsible for all running and queued native work.
func (s *Service) CheckNativeAdmission(ctx context.Context, project domain.ProjectID, member string) error {
	reader, ok := s.sessions.(interface {
		ListSessions(context.Context, domain.ProjectID) ([]domain.SessionRecord, error)
	})
	if !ok {
		return teamidentity.ErrAdmissionUnavailable
	}
	records, err := reader.ListSessions(ctx, project)
	if err != nil {
		return teamidentity.ErrAdmissionUnavailable
	}
	for _, record := range records {
		if record.ProjectID != project || record.IsTerminated || record.CloudOrigin != nil || record.Mode != domain.SessionModeChat || record.Kind != domain.KindWorker || !domain.TeamChatHarness(record.Harness) {
			continue
		}
		bound, err := teamidentity.Read(s.dataDir, project, record.ID, record.CreatedAt)
		if err != nil {
			return teamidentity.ErrAdmissionUnavailable
		}
		if bound != member {
			continue
		}
		if record.ProvisionState.WithDefault() != domain.SessionProvisionReady || s.isWaking(record.ID) {
			return teamidentity.ErrTransportBusy
		}
		history, err := s.Snapshot(ctx, record.ID)
		if err != nil || history.SessionID != record.ID {
			return teamidentity.ErrAdmissionUnavailable
		}
		switch history.Controller {
		case ports.ChatControllerReady, ports.ChatControllerStopped, ports.ChatControllerHibernated:
		case ports.ChatControllerBusy, ports.ChatControllerConnecting, ports.ChatControllerRecovering:
			return teamidentity.ErrTransportBusy
		default:
			return teamidentity.ErrAdmissionUnavailable
		}
		for _, turn := range history.Turns {
			if turn.State == domain.TurnStateQueued || turn.State == domain.TurnStateRunning {
				return teamidentity.ErrTransportBusy
			}
		}
	}
	return nil
}

func (s *Service) checkDirectAdmission(scope, member string) error {
	if apiproviders.New(s.dataDir).HasActiveTurn(scope, member) {
		return teamidentity.ErrTransportBusy
	}
	return nil
}

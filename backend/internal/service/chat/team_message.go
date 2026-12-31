package chat

import (
	"context"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/harnessendpoint"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
	"github.com/aoagents/agent-orchestrator/backend/internal/teamidentity"
)

var ErrTeamMessageUnavailable = errors.New("Choose an active team native Chat session with Accept Edits and Fast mode off")

func (s *Service) checkTeamMessage(ctx context.Context, record domain.SessionRecord, msg ports.ChatUserMessage) error {
	if !teamidentity.ValidTeamMessage(msg.ClientMessageID) || msg.Origin != domain.MessageOriginHuman ||
		strings.TrimSpace(msg.Text) == "" || len(msg.Text) > 16384 || len(msg.Content) != 0 || len(msg.Excerpts) != 0 || msg.Continuation || msg.AgentNote != "" || len(msg.MentionedProjectIDs) != 0 ||
		record.Mode != domain.SessionModeChat || record.Kind != domain.KindWorker || !domain.TeamChatHarness(record.Harness) || record.IsTerminated ||
		record.ProvisionState.WithDefault() != domain.SessionProvisionReady ||
		record.HibernatedAt != nil || record.CloudOrigin != nil {
		return ErrTeamMessageUnavailable
	}
	if configured, err := harnessendpoint.ForDataDir(s.dataDir).Configured(string(record.Harness)); configured || err != nil {
		return ErrTeamMessageUnavailable
	}
	if teamidentity.IsReadOnlyWorkflowMessage(msg.ClientMessageID) && record.Harness != domain.HarnessCodex {
		return ErrTeamMessageUnavailable
	}
	if record.Harness != domain.HarnessCodex && (s.teamSubscriptionCheck == nil || s.teamSubscriptionCheck(ctx, record.ID, record.Harness) != nil) {
		return ErrTeamMessageUnavailable
	}
	id, err := teamidentity.Read(s.dataDir, record.ProjectID, record.ID, record.CreatedAt)
	if err != nil || id == "" {
		return ErrTeamMessageUnavailable
	}
	reader, ok := s.sessions.(interface {
		GetProject(context.Context, string) (domain.ProjectRecord, bool, error)
	})
	if !ok {
		return ErrTeamMessageUnavailable
	}
	project, found, err := reader.GetProject(ctx, string(record.ProjectID))
	if err != nil || !found || !project.ArchivedAt.IsZero() {
		return ErrTeamMessageUnavailable
	}
	member, found := project.Config.TeamMember(id)
	if !found || member.Archived {
		return ErrTeamMessageUnavailable
	}
	return nil
}

// sendTeamMessage serializes with the native controller's other sends. It does
// not call the service's provider wake, switch or report piggyback flows.
func (c *Controller) sendTeamMessage(ctx context.Context, msg ports.ChatUserMessage) (domain.ConversationTurn, error) {
	c.sendMu.Lock()
	defer c.sendMu.Unlock()
	if !c.teamAccepting() || (teamidentity.IsWorkflowMessage(msg.ClientMessageID) && !c.teamReady(ctx)) {
		return domain.ConversationTurn{}, ErrTeamMessageUnavailable
	}
	return c.sendLocked(ctx, msg, !teamidentity.IsWorkflowMessage(msg.ClientMessageID), nil, nil, nil)
}

func (c *Controller) teamAccepting() bool {
	c.mu.Lock()
	blocked := c.pauseDrainForSwitch || c.handoff != controllerHandoffNone
	c.mu.Unlock()
	if blocked {
		return false
	}
	settings := c.Settings()
	if (c.State() != ports.ChatControllerReady && c.State() != ports.ChatControllerBusy) || settings.ApprovalMode != domain.PermissionModeAcceptEdits || settings.FastMode || settings.PlanMode || c.needsEndpointRefresh() {
		return false
	}
	return true
}

func (c *Controller) teamReady(ctx context.Context) bool {
	if !c.teamAccepting() || c.busy() || c.State() != ports.ChatControllerReady {
		return false
	}
	_, err := c.store.NextQueuedTurn(ctx, c.conversation.ID)
	return errors.Is(err, domain.ErrNoQueuedTurn)
}

// SetTeamSubscriptionCheck wires the verified native account service before serving requests.
func (s *Service) SetTeamSubscriptionCheck(check func(context.Context, domain.SessionID, domain.AgentHarness) error) {
	s.teamSubscriptionCheck = check
}

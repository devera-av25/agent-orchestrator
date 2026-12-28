package chat_test

import (
	"context"
	"errors"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
	chatsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/chat"
	"github.com/aoagents/agent-orchestrator/backend/internal/teamidentity"
)

func TestTeamMessageNativeReceipt(t *testing.T) {
	ctx := context.Background()
	h := newHarnessForHarness(t, domain.HarnessCodex)
	const memberID = "a1111111-1111-4111-8111-111111111111"
	msg := ports.ChatUserMessage{Text: "Read only", Origin: domain.MessageOriginHuman, ClientMessageID: teamidentity.GroupPrefix + memberID}
	if _, err := h.svc.Send(ctx, testSession, msg); !errors.Is(err, chatsvc.ErrTeamMessageUnavailable) {
		t.Fatalf("unassigned session: %v", err)
	}
	project, _, err := h.st.GetProject(ctx, string(testProject))
	if err != nil {
		t.Fatal(err)
	}
	project.Config.TeamMembers = []domain.TeamMember{{ID: memberID, Name: "QA", Role: "Review"}}
	if err := h.st.UpsertProject(ctx, project); err != nil {
		t.Fatal(err)
	}
	record, _, err := h.st.GetSession(ctx, testSession)
	if err != nil {
		t.Fatal(err)
	}
	record.Kind = domain.KindWorker
	if err := h.st.UpdateSession(ctx, record); err != nil {
		t.Fatal(err)
	}
	if err := teamidentity.Bind(h.rendersDir, testProject, testSession, record.CreatedAt, memberID); err != nil {
		t.Fatal(err)
	}
	if err := h.ctrl.SetSettings(ctx, domain.ConversationSettings{ApprovalMode: domain.PermissionModeAcceptEdits, FastMode: true}); err != nil {
		t.Fatal(err)
	}
	if _, err := h.svc.Send(ctx, testSession, msg); !errors.Is(err, chatsvc.ErrTeamMessageUnavailable) {
		t.Fatalf("fast mode: %v", err)
	}
	if len(h.conv.sentTexts()) != 0 {
		t.Fatal("rejected message sent")
	}
	if err := h.ctrl.SetSettings(ctx, domain.ConversationSettings{ApprovalMode: domain.PermissionModeAcceptEdits}); err != nil {
		t.Fatal(err)
	}
	turn, err := h.svc.Send(ctx, testSession, msg)
	if err != nil || turn.ID == "" {
		t.Fatalf("send: %v, %s", err, turn.ID)
	}
	retry, err := h.svc.Send(ctx, testSession, msg)
	if err != nil || retry.ID != turn.ID {
		t.Fatalf("retry: %v, %s", err, retry.ID)
	}
	if len(h.conv.sentTexts()) != 1 {
		t.Fatal("expected exactly one native provider send")
	}
	project.Config.TeamMembers[0].Archived = true
	if err := h.st.UpsertProject(ctx, project); err != nil {
		t.Fatal(err)
	}
	msg.ClientMessageID = teamidentity.DirectPrefix + memberID
	if _, err := h.svc.Send(ctx, testSession, msg); !errors.Is(err, chatsvc.ErrTeamMessageUnavailable) {
		t.Fatalf("archived: %v", err)
	}
	if len(h.conv.sentTexts()) != 1 {
		t.Fatal("archived agent sent")
	}
}

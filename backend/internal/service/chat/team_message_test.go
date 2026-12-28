package chat_test

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"testing"
	"time"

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

func TestTeamWorkflowThreeNativeTurns(t *testing.T) {
	ctx := t.Context()
	st := openStore(t)
	dataDir := t.TempDir()
	project, _, err := st.GetProject(ctx, string(testProject))
	if err != nil {
		t.Fatal(err)
	}
	ids := []domain.SessionID{"p1-2", "p1-3", "p1-4"}
	members := []domain.TeamMember{
		{ID: "a1111111-1111-4111-8111-111111111111", Name: "Architect", Role: "Plan"},
		{ID: "a2222222-2222-4222-8222-222222222222", Name: "Developer", Role: "Implement"},
		{ID: "a3333333-3333-4333-8333-333333333333", Name: "QA", Role: "Review"},
	}
	project.Config.TeamMembers = members
	if err := st.UpsertProject(ctx, project); err != nil {
		t.Fatal(err)
	}
	providers := make(map[domain.SessionID]*fakeConversation)
	for i, id := range ids {
		rec, err := st.CreateSession(ctx, domain.SessionRecord{ID: id, ProjectID: testProject, Kind: domain.KindWorker, Harness: domain.HarnessCodex, Mode: domain.SessionModeChat, CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC()})
		if err != nil {
			t.Fatal(err)
		}
		if err := teamidentity.Bind(dataDir, testProject, id, rec.CreatedAt, members[i].ID); err != nil {
			t.Fatal(err)
		}
		p := newFakeConversation()
		p.providerConversationID = "thread-" + string(id)
		providers[id] = p
	}
	svc := chatsvc.New(chatsvc.Options{Store: st, Sessions: st, Reader: fullSnapshotReader(st), PageReader: boundedSnapshotReader(st), DataDir: dataDir, NewID: rand.Text, Drivers: fakeRegistry{driver: fakeDriver{start: func(cfg ports.ChatStartConfig) (ports.ChatConversation, error) { return providers[cfg.SessionID], nil }}}, Log: slog.New(slog.DiscardHandler)})
	t.Cleanup(func() { svc.StopAll(context.Background()) })
	for _, id := range ids {
		c, err := svc.Start(ctx, chatsvc.StartConfig{SessionID: id, ProjectID: testProject, Harness: domain.HarnessCodex, WorkspacePath: t.TempDir(), Permissions: domain.PermissionModeAcceptEdits})
		if err != nil {
			t.Fatal(err)
		}
		if err := c.SetSettings(ctx, domain.ConversationSettings{ApprovalMode: domain.PermissionModeAcceptEdits}); err != nil {
			t.Fatal(err)
		}
	}
	req := chatsvc.TeamWorkflowRequest{ID: "b1111111-1111-4111-8111-111111111111", Architect: ids[0], Developer: ids[1], Reviewer: ids[2], Goal: "Read-only fixture"}
	duplicate := req
	duplicate.Reviewer = ids[0]
	if _, err := svc.StartTeamWorkflow(ctx, testProject, duplicate); err == nil {
		t.Fatal("same identity accepted")
	}
	if _, err := svc.StartTeamWorkflow(ctx, testProject, req); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.StartTeamWorkflow(ctx, testProject, req); err != nil {
		t.Fatal("same request recovery", err)
	}
	waitFor := func(check func() bool) {
		t.Helper()
		deadline := time.Now().Add(10 * time.Second)
		for time.Now().Before(deadline) {
			if check() {
				return
			}
			time.Sleep(20 * time.Millisecond)
		}
		run, _ := svc.TeamWorkflow(ctx, testProject)
		t.Fatalf("condition timed out; workflow: %+v", run)
	}
	for i, id := range ids {
		p := providers[id]
		waitFor(func() bool { return len(p.sentTexts()) == 1 })
		for _, later := range ids[i+1:] {
			if len(providers[later].sentTexts()) != 0 {
				t.Fatal("premature handoff")
			}
		}
		if i > 0 && !strings.Contains(p.sentTexts()[0], fmt.Sprintf("result-%d", i-1)) {
			t.Fatalf("previous result not forwarded: %s", p.sentTexts()[0])
		}
		text := fmt.Sprintf("result-%d\nTEAM_HANDOFF_READY", i)
		p.emit(ports.ChatEvent{Kind: ports.ChatEventMessageCompleted, ProviderTurnID: "provider-turn-1", ProviderItemID: "assistant-1", Text: text}, ports.ChatEvent{Kind: ports.ChatEventTurnCompleted, ProviderTurnID: "provider-turn-1", TurnState: domain.TurnStateCompleted})
	}
	waitFor(func() bool {
		run, err := svc.TeamWorkflow(ctx, testProject)
		return err == nil && run.State == "completed" && len(run.TurnIDs) == 3
	})
	for _, id := range ids {
		if len(providers[id].sentTexts()) != 1 || !providers[id].sentMessages()[0].Settings.ReadOnly {
			t.Fatal("duplicate provider turn")
		}
	}
	restarted := chatsvc.New(chatsvc.Options{Store: st, Sessions: st, DataDir: dataDir, Log: slog.New(slog.DiscardHandler)})
	run, err := restarted.TeamWorkflow(ctx, testProject)
	if err != nil || run.State != "completed" || len(run.TurnIDs) != 3 {
		t.Fatalf("state after restart: %+v, %v", run, err)
	}
}

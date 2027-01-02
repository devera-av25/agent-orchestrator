package chat_test

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/harnessendpoint"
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
	endpoints := harnessendpoint.ForDataDir(h.rendersDir)
	if _, err := endpoints.Save("codex", harnessendpoint.Input{BaseURL: "https://gateway.example.com/v1", APIKey: "fixture-key", AuthStyle: harnessendpoint.AuthBearer, Model: "fixture-model"}, time.Now()); err != nil {
		t.Fatal(err)
	}
	if _, err := h.svc.Send(ctx, testSession, msg); !errors.Is(err, chatsvc.ErrTeamMessageUnavailable) {
		t.Fatalf("custom API endpoint: %v", err)
	}
	if len(h.conv.sentTexts()) != 0 {
		t.Fatal("custom endpoint team send reached provider")
	}
	if err := endpoints.Delete("codex"); err != nil {
		t.Fatal(err)
	}
	if err := h.svc.CheckNativeAdmission(ctx, testProject, memberID); err != nil {
		t.Fatal("idle native session blocked", err)
	}
	unlock, err := teamidentity.AcquireAdmission(ctx, h.rendersDir, teamidentity.ProjectScope(project.ID, project.Path), memberID)
	if err != nil {
		t.Fatal(err)
	}
	waitCtx, cancel := context.WithTimeout(ctx, 100*time.Millisecond)
	_, waitErr := h.svc.Send(waitCtx, testSession, msg)
	cancel()
	unlock()
	if waitErr == nil || len(h.conv.sentTexts()) != 0 {
		t.Fatal("native send bypassed direct admission gate", waitErr)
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
	if err := h.svc.CheckNativeAdmission(ctx, testProject, memberID); !errors.Is(err, teamidentity.ErrTransportBusy) {
		t.Fatal("running native turn did not block direct admission", err)
	}
	if err := h.svc.CheckNativeAdmission(ctx, testProject, "independent"); err != nil {
		t.Fatal("unrelated member blocked", err)
	}
	queued := ports.ChatUserMessage{Text: "Queued team follow-up", Origin: domain.MessageOriginHuman, ClientMessageID: teamidentity.DirectPrefix + memberID}
	q, err := h.svc.Send(ctx, testSession, queued)
	if err != nil || q.State != domain.TurnStateQueued {
		t.Fatalf("busy queue: %+v %v", q, err)
	}
	if err := h.svc.CheckNativeAdmission(ctx, testProject, memberID); !errors.Is(err, teamidentity.ErrTransportBusy) {
		t.Fatal("queued native turn did not block direct admission", err)
	}
	q2, err := h.svc.Send(ctx, testSession, queued)
	if err != nil || q2.ID != q.ID || len(h.conv.sentTexts()) != 1 {
		t.Fatalf("queue receipt not idempotent: %+v %v", q2, err)
	}
	second := queued
	second.Text = "Second queued follow-up"
	second.ClientMessageID = teamidentity.GroupPrefix + "c1111111-1111-4111-8111-111111111111"
	q3, err := h.svc.Send(ctx, testSession, second)
	if err != nil || q3.State != domain.TurnStateQueued {
		t.Fatalf("second queue: %+v %v", q3, err)
	}
	for i, want := range []string{queued.Text, second.Text} {
		h.conv.emit(ports.ChatEvent{Kind: ports.ChatEventTurnCompleted, ProviderTurnID: fmt.Sprintf("provider-turn-%d", i+1), TurnState: domain.TurnStateCompleted})
		deadline := time.Now().Add(5 * time.Second)
		for time.Now().Before(deadline) && len(h.conv.sentTexts()) < i+2 {
			time.Sleep(20 * time.Millisecond)
		}
		sent := h.conv.sentTexts()
		if len(sent) != i+2 || sent[i+1] != want {
			t.Fatalf("separate FIFO provider sends: %v, wanted %q", sent, want)
		}
	}
	project.Config.TeamMembers[0].Archived = true
	if err := h.st.UpsertProject(ctx, project); err != nil {
		t.Fatal(err)
	}
	msg.ClientMessageID = teamidentity.DirectPrefix + "b1111111-1111-4111-8111-111111111111"
	if _, err := h.svc.Send(ctx, testSession, msg); !errors.Is(err, chatsvc.ErrTeamMessageUnavailable) {
		t.Fatalf("archived: %v", err)
	}
	if len(h.conv.sentTexts()) != 3 {
		t.Fatal("archived agent sent")
	}
}

func TestTeamWorkflowThreeNativeTurns(t *testing.T) {
	teamWorkflowNativeTurns(t, false, domain.HarnessCodex, 3)
}
func TestTeamWorkflowParallelNativeTurns(t *testing.T) {
	teamWorkflowNativeTurns(t, true, domain.HarnessCodex, 3)
}
func TestTeamWorkflowMixedNativeTurns(t *testing.T) {
	teamWorkflowNativeTurns(t, false, domain.HarnessAgy, 3)
}
func TestTeamWorkflowFlexibleNativeTurns(t *testing.T) {
	for _, count := range []int{2, 4, 6} {
		t.Run(fmt.Sprint(count), func(t *testing.T) { teamWorkflowNativeTurns(t, true, domain.HarnessCodex, count) })
	}
}
func TestTeamWorkflowParallelBlockedBeforeSynthesis(t *testing.T) {
	teamWorkflowNativeTurns(t, true, domain.HarnessCodex, 3, true)
}
func teamWorkflowNativeTurns(t *testing.T, parallel bool, developerHarness domain.AgentHarness, count int, blockParallel ...bool) {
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
	for len(ids) < count {
		i := len(ids) + 2
		ids = append(ids, domain.SessionID(fmt.Sprintf("p1-%d", i)))
		members = append(members, domain.TeamMember{ID: fmt.Sprintf("c%07d-1111-4111-8111-111111111111", i), Name: fmt.Sprintf("Specialist %d", i), Role: "Review"})
	}
	ids = ids[:count]
	members = members[:count]
	project.Config.TeamMembers = members
	if err := st.UpsertProject(ctx, project); err != nil {
		t.Fatal(err)
	}
	providers := make(map[domain.SessionID]*fakeConversation)
	harnesses := map[domain.SessionID]domain.AgentHarness{}
	for _, id := range ids {
		harnesses[id] = domain.HarnessCodex
	}
	harnesses[ids[1]] = developerHarness
	for i, id := range ids {
		rec, err := st.CreateSession(ctx, domain.SessionRecord{ID: id, ProjectID: testProject, Kind: domain.KindWorker, Harness: harnesses[id], Mode: domain.SessionModeChat, CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC()})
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
		c, err := svc.Start(ctx, chatsvc.StartConfig{SessionID: id, ProjectID: testProject, Harness: harnesses[id], WorkspacePath: t.TempDir(), Permissions: domain.PermissionModeAcceptEdits})
		if err != nil {
			t.Fatal(err)
		}
		if err := c.SetSettings(ctx, domain.ConversationSettings{ApprovalMode: domain.PermissionModeAcceptEdits}); err != nil {
			t.Fatal(err)
		}
	}
	req := chatsvc.TeamWorkflowRequest{ID: "b1111111-1111-4111-8111-111111111111", Architect: ids[0], Developer: ids[1], Reviewer: ids[len(ids)-1], Goal: "Read-only fixture", Parallel: parallel}
	if count != 3 {
		req.Participants = ids
	}
	if developerHarness != domain.HarnessCodex {
		svc.SetTeamSubscriptionCheck(func(_ context.Context, id domain.SessionID, h domain.AgentHarness) error {
			if id != ids[1] || h != developerHarness {
				t.Errorf("unexpected account check: %s %s", id, h)
			}
			return nil
		})
		if _, err := svc.StartTeamWorkflow(ctx, testProject, req); err == nil {
			t.Fatal("mixed read-only accepted")
		}
		req.Implement = true
	}
	if parallel {
		invalid := req
		invalid.Implement = true
		if _, err := svc.StartTeamWorkflow(ctx, testProject, invalid); err == nil {
			t.Fatal("parallel edit accepted")
		}
	}
	duplicate := req
	duplicate.Reviewer = ids[0]
	if count != 3 {
		duplicate.Participants = append([]domain.SessionID(nil), ids...)
		duplicate.Participants[count-1] = ids[0]
	}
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
	if parallel {
		waitFor(func() bool {
			for _, id := range ids[:count-1] {
				if len(providers[id].sentTexts()) != 1 {
					return false
				}
			}
			return true
		})
		if len(providers[ids[count-1]].sentTexts()) != 0 {
			t.Fatal("premature synthesis")
		}
		if len(blockParallel) > 0 && blockParallel[0] {
			providers[ids[1]].emit(ports.ChatEvent{Kind: ports.ChatEventMessageCompleted, ProviderTurnID: "provider-turn-1", ProviderItemID: "assistant-1", Text: "Cannot complete\nTEAM_HANDOFF_BLOCKED"}, ports.ChatEvent{Kind: ports.ChatEventTurnCompleted, ProviderTurnID: "provider-turn-1", TurnState: domain.TurnStateCompleted})
			waitFor(func() bool {
				run, err := svc.TeamWorkflow(ctx, testProject)
				return err == nil && run.State == "blocked" && run.Stages[1].State == "blocked" && run.Stages[0].State == "dispatched" && run.Stages[2].State == "waiting"
			})
			if len(providers[ids[2]].sentTexts()) != 0 {
				t.Fatal("synthesis dispatched despite missing handoff")
			}
			return
		}
	}
	for i, id := range ids {
		p := providers[id]
		waitFor(func() bool { return len(p.sentTexts()) == 1 })
		for j, later := range ids[i+1:] {
			if len(providers[later].sentTexts()) != 0 && !(parallel && i+1+j < count-1) {
				t.Fatal("premature handoff")
			}
		}
		if i > 0 && !(parallel && i < count-1) && !strings.Contains(p.sentTexts()[0], fmt.Sprintf("result-%d", i-1)) {
			t.Fatalf("previous result not forwarded: %s", p.sentTexts()[0])
		}
		if i == count-1 && !strings.Contains(p.sentTexts()[0], "result-0") {
			t.Fatal("missing Architect result")
		}
		text := fmt.Sprintf("result-%d\nTEAM_HANDOFF_READY", i)
		if i == count-1 {
			text = fmt.Sprintf("result-%d\nTEAM_REVIEW: PASS", i)
		}
		p.emit(ports.ChatEvent{Kind: ports.ChatEventMessageCompleted, ProviderTurnID: "provider-turn-1", ProviderItemID: "assistant-1", Text: text}, ports.ChatEvent{Kind: ports.ChatEventTurnCompleted, ProviderTurnID: "provider-turn-1", TurnState: domain.TurnStateCompleted})
	}
	waitFor(func() bool {
		run, err := svc.TeamWorkflow(ctx, testProject)
		return err == nil && run.State == "completed" && len(run.TurnIDs) == count
	})
	for _, id := range ids {
		if len(providers[id].sentTexts()) != 1 || providers[id].sentMessages()[0].Settings.ReadOnly != (!req.Implement || id != ids[1]) {
			t.Fatal("duplicate provider turn")
		}
	}
	restarted := chatsvc.New(chatsvc.Options{Store: st, Sessions: st, DataDir: dataDir, Log: slog.New(slog.DiscardHandler)})
	run, err := restarted.TeamWorkflow(ctx, testProject)
	if err != nil || run.State != "completed" || len(run.TurnIDs) != count || run.ReviewVerdict != "pass" || len(run.Stages) != count {
		t.Fatalf("state after restart: %+v, %v", run, err)
	}
	for i, stage := range run.Stages {
		if stage.State != "completed" || stage.TurnID != run.TurnIDs[i] || stage.SessionID != ids[i] || stage.MemberID != members[i].ID || stage.ResultBytes == 0 {
			t.Fatalf("incorrect persistent stage: %+v", stage)
		}
	}
}

func TestTeamContinuityNativeDispatch(t *testing.T) {
	ctx := t.Context()
	h := newHarnessForHarness(t, domain.HarnessCodex)
	const member = "a1111111-1111-4111-8111-111111111111"
	project, _, err := h.st.GetProject(ctx, string(testProject))
	if err != nil {
		t.Fatal(err)
	}
	project.Config.TeamMembers = []domain.TeamMember{{ID: member, Name: "QA", Role: "Review"}}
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
	if err := teamidentity.Bind(h.rendersDir, testProject, testSession, record.CreatedAt, member); err != nil {
		t.Fatal(err)
	}
	if err := h.ctrl.SetSettings(ctx, domain.ConversationSettings{ApprovalMode: domain.PermissionModeAcceptEdits}); err != nil {
		t.Fatal(err)
	}
	scope := teamidentity.ProjectScope(project.ID, project.Path)
	fixture := fmt.Sprintf(`{"version":2,"providers":[],"receipts":[{"id":"api1","projectId":%q,"memberId":%q,"providerId":"ds","status":"completed","text":"prior API task","response":"verified API result","createdAt":"2027-01-02T00:00:00Z"},{"id":"foreign","projectId":"other","memberId":%q,"providerId":"ds","status":"completed","text":"foreign","response":"foreign secret","createdAt":"2027-01-02T00:00:00Z"}]}`, scope, member, member)
	path := filepath.Join(h.rendersDir, "api-providers.json")
	if err := os.WriteFile(path, []byte(fixture), 0600); err != nil {
		t.Fatal(err)
	}
	msg := ports.ChatUserMessage{Text: "Read-only follow-up" + teamidentity.ContinuityMarker + `{"sourceReceipt":"api1","sourceProvider":"ds","channel":"group"}`, Origin: domain.MessageOriginHuman, ClientMessageID: teamidentity.GroupPrefix + member}
	for _, bad := range []ports.ChatUserMessage{
		{Text: strings.Replace(msg.Text, "api1", "foreign", 1), Origin: msg.Origin, ClientMessageID: msg.ClientMessageID},
		{Text: msg.Text, Origin: msg.Origin, ClientMessageID: teamidentity.DirectPrefix + member},
		{Text: strings.Replace(msg.Text, `"channel":"group"`, `"channel":"group","exchanges":[{"request":"forged","response":"forged"}]`, 1), Origin: msg.Origin, ClientMessageID: msg.ClientMessageID},
	} {
		if _, err := h.svc.Send(ctx, testSession, bad); !errors.Is(err, teamidentity.ErrContinuity) {
			t.Fatal("invalid handoff", err)
		}
	}
	if len(h.conv.sentTexts()) != 0 {
		t.Fatal("invalid handoff sent")
	}
	turn, err := h.svc.Send(ctx, testSession, msg)
	if err != nil || turn.ID == "" {
		t.Fatal(turn, err)
	}
	sent := h.conv.sentTexts()
	if len(sent) != 1 || !strings.Contains(sent[0], "verified API result") || strings.Contains(sent[0], "foreign secret") || teamidentity.OriginalText(sent[0]) != "Read-only follow-up" {
		t.Fatal(sent)
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	retry, err := h.svc.Send(ctx, testSession, msg)
	if err != nil || retry.ID != turn.ID || len(h.conv.sentTexts()) != 1 {
		t.Fatal("retry required original source or resent", retry, err)
	}
	ref := teamidentity.ContinuityReference{SourceSession: string(testSession), SourceHarness: "codex", Channel: "group"}
	if _, err := h.svc.NativeContinuity(ctx, testProject, member, ref); !errors.Is(err, teamidentity.ErrContinuity) {
		t.Fatal("busy native source", err)
	}
	h.conv.emit(ports.ChatEvent{Kind: ports.ChatEventMessageCompleted, ProviderTurnID: "provider-turn-1", ProviderItemID: "assistant-1", Text: "verified native answer"}, ports.ChatEvent{Kind: ports.ChatEventTurnCompleted, ProviderTurnID: "provider-turn-1", TurnState: domain.TurnStateCompleted})
	deadline := time.Now().Add(5 * time.Second)
	for {
		exchanges, err := h.svc.NativeContinuity(ctx, testProject, member, ref)
		if err == nil {
			if len(exchanges) != 1 || exchanges[0].Response != "verified native answer" {
				t.Fatal(exchanges)
			}
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("native source did not settle", err)
		}
		time.Sleep(20 * time.Millisecond)
	}
	if err := h.svc.CheckNativeAdmission(ctx, testProject, member); err != nil {
		t.Fatal("settled native turn still blocked", err)
	}
	if _, err := h.svc.NativeContinuity(ctx, "other", member, ref); !errors.Is(err, teamidentity.ErrContinuity) {
		t.Fatal("foreign project", err)
	}
	if _, err := h.svc.NativeContinuity(ctx, testProject, "other", ref); !errors.Is(err, teamidentity.ErrContinuity) {
		t.Fatal("foreign member", err)
	}
	ref.Channel = "direct"
	if _, err := h.svc.NativeContinuity(ctx, testProject, member, ref); !errors.Is(err, teamidentity.ErrContinuity) {
		t.Fatal("group source exposed in DM", err)
	}
}

package chat

import (
	"errors"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/teamidentity"
)

func TestNativeContinuityExcludesMixedAndUnsettledTurns(t *testing.T) {
	snapshot := Snapshot{SessionID: "p1-1"}
	add := func(id, prefix, response string, state domain.TurnState) {
		snapshot.Turns = append(snapshot.Turns, domain.ConversationTurn{ID: id, State: state, HandledBySessionID: snapshot.SessionID})
		snapshot.Messages = append(snapshot.Messages, domain.ConversationMessage{TurnID: id, Role: domain.MessageRoleUser, Origin: domain.MessageOriginHuman, ClientMessageID: prefix + "a1111111-1111-4111-8111-111111111111", Text: id}, domain.ConversationMessage{TurnID: id, Role: domain.MessageRoleAssistant, Text: response})
	}
	add("group", teamidentity.GroupPrefix, "public", domain.TurnStateCompleted)
	add("dm", teamidentity.DirectPrefix, "private", domain.TurnStateCompleted)
	add("mixed", teamidentity.GroupPrefix, "mixed result", domain.TurnStateCompleted)
	snapshot.Messages = append(snapshot.Messages, domain.ConversationMessage{TurnID: "mixed", Role: domain.MessageRoleUser, Origin: domain.MessageOriginHuman, ClientMessageID: teamidentity.DirectPrefix + "b1111111-1111-4111-8111-111111111111", Text: "private mixed"})
	add("streaming", teamidentity.GroupPrefix, "partial", domain.TurnStateCompleted)
	snapshot.Messages[len(snapshot.Messages)-1].Streaming = true
	add("copied", teamidentity.GroupPrefix, "other session", domain.TurnStateCompleted)
	snapshot.Turns[len(snapshot.Turns)-1].HandledBySessionID = "foreign"
	add("failed", teamidentity.GroupPrefix, "failed", domain.TurnStateFailed)
	add("workflow", teamidentity.WorkflowPrefix, "workflow", domain.TurnStateCompleted)
	add("batched", teamidentity.GroupPrefix, "batched", domain.TurnStateCompleted)
	snapshot.BatchedDeliveries = []domain.ConversationBatchedDelivery{{TurnID: "batched", DeliveredWithTurnID: "different"}}
	for _, channel := range []string{"group", "direct"} {
		got, err := nativeContinuityExchanges(snapshot, channel)
		want := "public"
		if channel == "direct" {
			want = "private"
		}
		if err != nil || len(got) != 1 || got[0].Response != want {
			t.Fatal(channel, got, err)
		}
	}
	add("busy", teamidentity.GroupPrefix, "busy", domain.TurnStateQueued)
	if _, err := nativeContinuityExchanges(snapshot, "group"); !errors.Is(err, teamidentity.ErrContinuity) {
		t.Fatal(err)
	}
}

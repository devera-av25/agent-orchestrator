package chat

import (
	"github.com/aoagents/agent-orchestrator/backend/internal/teamidentity"
	"strings"
	"testing"
)

func TestTeamSharedContextExcludesPrivateNotes(t *testing.T) {
	graph := teamidentity.Knowledge{Nodes: []teamidentity.KnowledgeNode{
		{ID: "member", Kind: "memory", Text: "PRIVATE_MEMBER"},
		{ID: "session-note", Kind: "memory", Text: "PRIVATE_SESSION"},
		{ID: "a1", Kind: "agent", Label: "Architect", Text: "Plan"},
		{ID: "shared", Kind: "memory", Text: "shared marker " + strings.Repeat("x", 4000)},
	}}
	result := sharedWorkflowContext(graph)
	if !strings.Contains(result, "Architect: Plan") || !strings.Contains(result, "shared marker") || !strings.Contains(result, "truncated") || len(result) > 2600 || strings.Contains(result, "PRIVATE") {
		t.Fatalf("bad shared context: %s", result)
	}
}

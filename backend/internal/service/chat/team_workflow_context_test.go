package chat

import (
	"fmt"
	"github.com/aoagents/agent-orchestrator/backend/internal/teamidentity"
	"strings"
	"testing"
	"unicode/utf8"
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

func TestTeamWorkflowBoundedOrderedEvidence(t *testing.T) {
	stages := make([]TeamWorkflowStage, 5)
	results := make([]string, 5)
	for i := range stages {
		stages[i].MemberID = "member"
		results[i] = fmt.Sprintf("HEAD-%d ", i) + strings.Repeat("é", 10000) + fmt.Sprintf(" TAIL-%d", i)
	}
	evidence := workflowEvidence(stages, results)
	if len(evidence) > 6000 || !utf8.ValidString(evidence) {
		t.Fatalf("unbounded or invalid evidence: %d", len(evidence))
	}
	for i := range stages {
		for _, marker := range []string{fmt.Sprintf("HEAD-%d", i), fmt.Sprintf("TAIL-%d", i)} {
			if !strings.Contains(evidence, marker) {
				t.Fatal("missing evidence", marker)
			}
		}
	}
	if handoffReady("TEAM_HANDOFF_READY") || handoffReady("findings\nTEAM_HANDOFF_READY followed by text") || !handoffReady("findings\nTEAM_HANDOFF_READY") {
		t.Fatal("bad handoff parser")
	}
	if workflowReviewVerdict("TEAM_REVIEW: PASS") != "unverified" || workflowReviewVerdict("The marker TEAM_REVIEW: PASS is expected") != "unverified" || workflowReviewVerdict("evidence\nTEAM_REVIEW: FAIL") != "fail" || workflowReviewVerdict("evidence\nTEAM_REVIEW: PASS") != "pass" {
		t.Fatal("bad verdict parser")
	}
}

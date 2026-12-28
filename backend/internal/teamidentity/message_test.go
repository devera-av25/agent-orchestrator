package teamidentity

import "testing"

func TestTeamMessageNamespace(t *testing.T) {
	const id = "a1111111-1111-4111-8111-111111111111"
	for _, prefix := range []string{GroupPrefix, DirectPrefix} {
		if !IsTeamMessage(prefix+id) || !ValidTeamMessage(prefix+id) {
			t.Fatal("valid team message rejected")
		}
		if !IsTeamMessage(prefix+"bad") || ValidTeamMessage(prefix+"bad") {
			t.Fatal("invalid team message accepted")
		}
	}
	if IsTeamMessage(id) || ValidTeamMessage(id) {
		t.Fatal("ordinary id classified as team message")
	}
}

func TestWorkflowMessageIDsAreScoped(t *testing.T) {
	const id = "a1111111-1111-4111-8111-111111111111"
	a := WorkflowMessageID(id, 0, true)
	b := WorkflowMessageID(id, 1, false)
	if a == b || a != WorkflowMessageID(id, 0, true) || !ValidTeamMessage(a) || !ValidTeamMessage(b) || !IsWorkflowMessage(a) || !IsReadOnlyWorkflowMessage(a) || IsReadOnlyWorkflowMessage(b) {
		t.Fatal("workflow keys are not stable, distinct and scoped")
	}
}

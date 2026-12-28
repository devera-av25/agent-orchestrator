package teamidentity

import (
	"crypto/sha256"
	"fmt"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

const GroupPrefix = "ao-team-group-"
const DirectPrefix = "ao-team-dm-"
const WorkflowPrefix = GroupPrefix + "workflow-"
const ReadOnlyWorkflowPrefix = GroupPrefix + "readonly-"

func IsTeamMessage(id string) bool {
	return strings.HasPrefix(id, GroupPrefix) || strings.HasPrefix(id, DirectPrefix)
}

func ValidTeamMessage(id string) bool {
	for _, prefix := range []string{WorkflowPrefix, ReadOnlyWorkflowPrefix, GroupPrefix, DirectPrefix} {
		if strings.HasPrefix(id, prefix) {
			return domain.ValidTeamMemberID(strings.TrimPrefix(id, prefix))
		}
	}
	return false
}

// WorkflowMessageID derives a distinct native idempotency key for each stage.
func WorkflowMessageID(run string, stage int, readOnly bool) string {
	h := sha256.Sum256([]byte(fmt.Sprintf("%s:%d", run, stage)))
	h[6] = (h[6] & 0x0f) | 0x40
	h[8] = (h[8] & 0x3f) | 0x80
	prefix := WorkflowPrefix
	if readOnly {
		prefix = ReadOnlyWorkflowPrefix
	}
	return prefix + fmt.Sprintf("%x-%x-%x-%x-%x", h[:4], h[4:6], h[6:8], h[8:10], h[10:16])
}

func IsWorkflowMessage(id string) bool {
	return strings.HasPrefix(id, WorkflowPrefix) || strings.HasPrefix(id, ReadOnlyWorkflowPrefix)
}

func IsReadOnlyWorkflowMessage(id string) bool {
	return strings.HasPrefix(id, ReadOnlyWorkflowPrefix)
}

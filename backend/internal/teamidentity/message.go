package teamidentity

import (
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

const GroupPrefix = "ao-team-group-"
const DirectPrefix = "ao-team-dm-"

func IsTeamMessage(id string) bool {
	return strings.HasPrefix(id, GroupPrefix) || strings.HasPrefix(id, DirectPrefix)
}

func ValidTeamMessage(id string) bool {
	for _, prefix := range []string{GroupPrefix, DirectPrefix} {
		if strings.HasPrefix(id, prefix) {
			return domain.ValidTeamMemberID(strings.TrimPrefix(id, prefix))
		}
	}
	return false
}

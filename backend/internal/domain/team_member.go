package domain

import (
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
)

var teamMemberIDPattern = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

type TeamMember struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	Role         string `json:"role"`
	Instructions string `json:"instructions,omitempty"`
	Model        string `json:"model,omitempty"`
	Effort       string `json:"effort,omitempty"`
	Archived     bool   `json:"archived,omitempty"`
}

func ValidTeamMemberID(id string) bool { return teamMemberIDPattern.MatchString(id) }

func (c ProjectConfig) TeamMember(id string) (TeamMember, bool) {
	for _, member := range c.TeamMembers {
		if member.ID == id {
			return member, true
		}
	}
	return TeamMember{}, false
}

func validateTeamMembers(members []TeamMember) error {
	if len(members) > 32 {
		return errors.New("team roster supports at most 32 identities including archived members")
	}
	ids, names := map[string]bool{}, map[string]bool{}
	for _, member := range members {
		name := strings.ToLower(strings.TrimSpace(member.Name))
		if !ValidTeamMemberID(member.ID) || ids[member.ID] {
			return errors.New("team member IDs must be unique UUIDs")
		}
		if name == "" || strings.TrimSpace(member.Role) == "" || (!member.Archived && names[name]) {
			return errors.New("active team members need unique names and a role")
		}
		for _, field := range []struct {
			value string
			limit int
		}{{member.Name, 64}, {member.Role, 128}, {member.Model, 256}, {member.Effort, 64}} {
			if field.value != strings.TrimSpace(field.value) || utf8.RuneCountInString(field.value) > field.limit || strings.IndexFunc(field.value, unicode.IsControl) >= 0 {
				return errors.New("invalid team member name, role, model or effort")
			}
		}
		if len(member.Instructions) > 16384 || strings.ContainsRune(member.Instructions, 0) {
			return errors.New("invalid team member instructions")
		}
		ids[member.ID] = true
		if !member.Archived {
			names[name] = true
		}
	}
	return nil
}

// ValidateWorkforce uses the same identity constraints as project bindings.
func ValidateWorkforce(members []TeamMember) error { return validateTeamMembers(members) }

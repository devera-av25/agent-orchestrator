package controllers

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sync"

	"github.com/aoagents/agent-orchestrator/backend/internal/access"
	"github.com/aoagents/agent-orchestrator/backend/internal/caller"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/envelope"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/requestscope"
)

// Workforce contains only reusable role definitions, never project memory or credentials.
type Workforce struct {
	Revision string              `json:"revision"`
	Members  []domain.TeamMember `json:"members"`
}

var workforceMu sync.Mutex

func defaultWorkforce() []domain.TeamMember {
	roles := []string{"Tech Lead", "Architect", "Developer", "Frontend Developer", "Backend Developer", "Mobile Developer", "Database Engineer", "QA Engineer", "Code Reviewer", "Security Engineer", "DevOps Engineer", "Performance Engineer", "UI/UX Designer", "Game Designer", "Graphics Engineer", "Media Engineer", "AI/ML Engineer", "Researcher", "Technical Writer"}
	result := make([]domain.TeamMember, 0, len(roles))
	for i, role := range roles {
		result = append(result, domain.TeamMember{ID: fmt.Sprintf("a0000000-0000-4000-8000-%012d", i+1), Name: "AI " + role, Role: role})
	}
	return result
}
func workforceRevision(members []domain.TeamMember) string {
	data, _ := json.Marshal(members)
	return fmt.Sprintf("%x", sha256.Sum256(data))
}
func readWorkforce(dir string) (Workforce, error) {
	members := defaultWorkforce()
	data, err := os.ReadFile(filepath.Join(dir, "workforce.json"))
	if err == nil {
		if err = json.Unmarshal(data, &members); err != nil {
			return Workforce{}, err
		}
	} else if !os.IsNotExist(err) {
		return Workforce{}, err
	}
	if err = domain.ValidateWorkforce(members); err != nil {
		return Workforce{}, err
	}
	return Workforce{Revision: workforceRevision(members), Members: members}, nil
}
func (c *SettingsController) workforce(w http.ResponseWriter, r *http.Request) {
	if requestscope.IsLAN(r.Context()) || caller.From(r.Context()) != "" || access.CallerFrom(r.Context()).Grant != nil {
		envelope.WriteAPIError(w, r, http.StatusForbidden, "forbidden", "WORKFORCE_LOCAL_ONLY", "Workforce settings require a local user", nil)
		return
	}
	if !filepath.IsAbs(c.DataDir) {
		envelope.WriteAPIError(w, r, http.StatusServiceUnavailable, "unavailable", "WORKFORCE_UNAVAILABLE", "Permanent local data directory unavailable", nil)
		return
	}
	workforceMu.Lock()
	defer workforceMu.Unlock()
	current, err := readWorkforce(c.DataDir)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	if r.Method == http.MethodGet {
		envelope.WriteJSON(w, http.StatusOK, current)
		return
	}
	var next Workforce
	if !decodeConversationBodyLimit(w, r, &next, 1024*1024) {
		return
	}
	if next.Revision != current.Revision {
		envelope.WriteAPIError(w, r, http.StatusConflict, "conflict", "WORKFORCE_CHANGED", "Workforce changed; reload before saving", nil)
		return
	}
	if err = domain.ValidateWorkforce(next.Members); err != nil {
		envelope.WriteAPIError(w, r, http.StatusBadRequest, "validation", "WORKFORCE_INVALID", err.Error(), nil)
		return
	}
	data, err := json.MarshalIndent(next.Members, "", "  ")
	if err == nil {
		err = os.MkdirAll(c.DataDir, 0700)
	}
	if err == nil {
		var f *os.File
		f, err = os.CreateTemp(c.DataDir, ".workforce-*")
		if err == nil {
			defer os.Remove(f.Name())
			_, err = f.Write(data)
			if closeErr := f.Close(); err == nil {
				err = closeErr
			}
			if err == nil {
				err = os.Rename(f.Name(), filepath.Join(c.DataDir, "workforce.json"))
			}
		}
	}
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	next.Revision = workforceRevision(next.Members)
	envelope.WriteJSON(w, http.StatusOK, next)
}

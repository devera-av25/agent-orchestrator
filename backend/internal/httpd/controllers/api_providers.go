package controllers

import (
	"context"
	"errors"
	"net/http"
	"path/filepath"

	"github.com/aoagents/agent-orchestrator/backend/internal/access"
	"github.com/aoagents/agent-orchestrator/backend/internal/caller"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/envelope"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/requestscope"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/apiproviders"
	"github.com/aoagents/agent-orchestrator/backend/internal/teamidentity"
)

type DisableAPIProviderRequest struct {
	ID string `json:"id"`
}

func apiProviderLocal(w http.ResponseWriter, r *http.Request, dir string) bool {
	if requestscope.IsLAN(r.Context()) || caller.From(r.Context()) != "" || access.CallerFrom(r.Context()).Grant != nil {
		envelope.WriteAPIError(w, r, http.StatusForbidden, "forbidden", "API_PROVIDER_LOCAL_ONLY", "API providers require a local user", nil)
		return false
	}
	if !filepath.IsAbs(dir) {
		apiProviderError(w, r, apiproviders.ErrUnavailable)
		return false
	}
	return true
}
func apiProviderError(w http.ResponseWriter, r *http.Request, err error) {
	status, code := http.StatusServiceUnavailable, "API_PROVIDER_UNAVAILABLE"
	switch {
	case errors.Is(err, apiproviders.ErrOutputLimit):
		status, code = http.StatusBadRequest, "API_PROVIDER_OUTPUT_LIMIT"
	case errors.Is(err, apiproviders.ErrBudgetUnknown):
		status, code = http.StatusTooManyRequests, "API_PROVIDER_BUDGET_UNKNOWN"
	case errors.Is(err, apiproviders.ErrInvalid):
		status, code = http.StatusBadRequest, "API_PROVIDER_INVALID"
	case errors.Is(err, apiproviders.ErrBudget):
		status, code = http.StatusTooManyRequests, "API_PROVIDER_BUDGET"
	case errors.Is(err, teamidentity.ErrTransportBusy):
		status, code = http.StatusConflict, "TEAM_TRANSPORT_BUSY"
	case errors.Is(err, teamidentity.ErrAdmissionUnavailable):
		status, code = http.StatusServiceUnavailable, "TEAM_ADMISSION_UNAVAILABLE"
	case errors.Is(err, teamidentity.ErrContinuity):
		status, code = http.StatusConflict, "TEAM_CONTINUITY_UNAVAILABLE"
	case errors.Is(err, apiproviders.ErrBusy):
		status, code = http.StatusConflict, "API_PROVIDER_BUSY"
	case errors.Is(err, apiproviders.ErrConflict):
		status, code = http.StatusConflict, "API_PROVIDER_CONFLICT"
	case errors.Is(err, apiproviders.ErrProvider):
		status, code = http.StatusBadGateway, "API_PROVIDER_FAILED"
	}
	message := "API provider unavailable"
	switch status {
	case http.StatusBadRequest:
		message = apiproviders.ErrInvalid.Error()
	case http.StatusTooManyRequests:
		message = apiproviders.ErrBudget.Error()
	case http.StatusConflict:
		message = apiproviders.ErrConflict.Error()
	case http.StatusBadGateway:
		message = apiproviders.ErrProvider.Error()
	}
	if errors.Is(err, teamidentity.ErrTransportBusy) || errors.Is(err, teamidentity.ErrAdmissionUnavailable) {
		message = err.Error()
	}
	if errors.Is(err, teamidentity.ErrContinuity) {
		message = teamidentity.ErrContinuity.Error()
	}
	if errors.Is(err, apiproviders.ErrBusy) {
		message = apiproviders.ErrBusy.Error()
	}
	if errors.Is(err, apiproviders.ErrOutputLimit) {
		message = apiproviders.ErrOutputLimit.Error()
	}
	if errors.Is(err, apiproviders.ErrBudgetUnknown) {
		message = apiproviders.ErrBudgetUnknown.Error()
	}
	envelope.WriteAPIError(w, r, status, "api_provider", code, message, nil)
}
func (c *SettingsController) apiProviders(w http.ResponseWriter, r *http.Request) {
	if !apiProviderLocal(w, r, c.DataDir) {
		return
	}
	store := apiproviders.New(c.DataDir)
	var result apiproviders.Registry
	var err error
	if r.Method == http.MethodGet {
		result, err = store.List()
	} else {
		var req apiproviders.SaveRequest
		if !decodeConversationBodyLimit(w, r, &req, 64<<10) {
			return
		}
		result, err = store.Save(r.Context(), req)
	}
	if err != nil {
		apiProviderError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, result)
}
func (c *SettingsController) disableAPIProvider(w http.ResponseWriter, r *http.Request) {
	if !apiProviderLocal(w, r, c.DataDir) {
		return
	}
	var req DisableAPIProviderRequest
	if !decodeConversationBodyLimit(w, r, &req, 4096) {
		return
	}
	result, err := apiproviders.New(c.DataDir).Disable(req.ID)
	if err != nil {
		apiProviderError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, result)
}
func (c *ProjectsController) apiTeamMessages(w http.ResponseWriter, r *http.Request) {
	if !apiProviderLocal(w, r, c.DataDir) {
		return
	}
	if c.Mgr == nil {
		apiProviderError(w, r, apiproviders.ErrUnavailable)
		return
	}
	got, err := c.Mgr.Get(r.Context(), projectID(r))
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	if got.Project == nil {
		apiProviderError(w, r, apiproviders.ErrUnavailable)
		return
	}
	p := got.Project
	scope := teamidentity.ProjectScope(string(p.ID), p.Path)
	store := apiproviders.New(c.DataDir)
	if r.Method == http.MethodGet {
		history, err := store.History(scope)
		if err != nil {
			apiProviderError(w, r, err)
			return
		}
		envelope.WriteJSON(w, http.StatusOK, history)
		return
	}
	var req apiproviders.Request
	if !decodeConversationBodyLimit(w, r, &req, 64<<10) {
		return
	}
	resolveMember := func(id string) (domain.TeamMember, bool) {
		if p.Config != nil {
			if m, found := p.Config.TeamMember(id); found {
				return m, !m.Archived
			}
		}
		workforceMu.Lock()
		roster, readErr := readWorkforce(c.DataDir)
		workforceMu.Unlock()
		if readErr != nil {
			return domain.TeamMember{}, false
		}
		for _, m := range roster.Members {
			if m.ID == id {
				return m, !m.Archived
			}
		}
		return domain.TeamMember{}, false
	}
	member, found := resolveMember(req.MemberID)
	if !found {
		apiProviderError(w, r, apiproviders.ErrInvalid)
		return
	}
	identity := apiproviders.Identity{ID: member.ID, Name: member.Name, Role: member.Role, Instructions: member.Instructions}
	reviewerID, err := apiproviders.RepositoryReviewer(req.Text)
	if err != nil {
		apiProviderError(w, r, err)
		return
	}
	var reviewer apiproviders.Identity
	if reviewerID != "" {
		review, ok := resolveMember(reviewerID)
		if !ok || review.ID == member.ID {
			apiProviderError(w, r, apiproviders.ErrInvalid)
			return
		}
		reviewer = apiproviders.Identity{ID: review.ID, Name: review.Name, Role: review.Role, Instructions: review.Instructions}
	}
	store.SetNativeAdmission(func(ctx context.Context, member string) error {
		if c.Continuity == nil {
			return teamidentity.ErrAdmissionUnavailable
		}
		return c.Continuity.CheckNativeAdmission(ctx, p.ID, member)
	})
	if c.Continuity != nil {
		store.SetNativeContinuity(func(ctx context.Context, member string, ref teamidentity.ContinuityReference) ([]teamidentity.ContinuityExchange, error) {
			return c.Continuity.NativeContinuity(ctx, p.ID, member, ref)
		})
	}
	result, err := store.RunRepositoryWorkflow(r.Context(), scope, identity, reviewer, req, p.Path)
	if err != nil {
		apiProviderError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, result)
}

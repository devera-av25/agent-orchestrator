package controllers

import (
	"context"
	"net/http"

	"github.com/go-chi/chi/v5"

	"github.com/aoagents/agent-orchestrator/backend/internal/access"
	sessioncaller "github.com/aoagents/agent-orchestrator/backend/internal/caller"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apispec"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/envelope"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/requestscope"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
	chatsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/chat"
	"github.com/aoagents/agent-orchestrator/backend/internal/teamidentity"
)

type TeamWorkflowStartRequest = chatsvc.TeamWorkflowRequest
type TeamWorkflowResponse = chatsvc.TeamWorkflow
type TeamKnowledgeResponse = teamidentity.Knowledge
type TeamKnowledgeProbeResponse = ports.TeamKnowledgeProbe

type TeamWorkflowCancelRequest struct {
	ID string `json:"id"`
}

type teamWorkflowService interface {
	TeamWorkflow(context.Context, domain.ProjectID) (chatsvc.TeamWorkflow, error)
	StartTeamWorkflow(context.Context, domain.ProjectID, chatsvc.TeamWorkflowRequest) (chatsvc.TeamWorkflow, error)
	CancelTeamWorkflow(context.Context, domain.ProjectID, string) (chatsvc.TeamWorkflow, error)
	TeamKnowledge(context.Context, domain.SessionID) (teamidentity.Knowledge, error)
}

func (c *ConversationsController) teamService(w http.ResponseWriter, r *http.Request, self string) (teamWorkflowService, bool) {
	caller := sessioncaller.From(r.Context())
	if requestscope.IsLAN(r.Context()) || access.CallerFrom(r.Context()).Grant != nil || (caller != "" && string(caller) != self) {
		envelope.WriteAPIError(w, r, http.StatusForbidden, "forbidden", "TEAM_LOCAL_ONLY", "Team workflows require a local user; knowledge is limited to the caller's own session", nil)
		return nil, false
	}
	svc, ok := c.Svc.(teamWorkflowService)
	if !ok {
		apispec.NotImplemented(w, r, r.Method, r.URL.Path)
	}
	return svc, ok
}

func (c *ConversationsController) teamWorkflow(w http.ResponseWriter, r *http.Request) {
	svc, ok := c.teamService(w, r, "")
	if !ok {
		return
	}
	run, err := svc.TeamWorkflow(r.Context(), domain.ProjectID(chi.URLParam(r, "id")))
	if err != nil {
		writeConversationErrorWithCode(w, r, err, "TEAM_WORKFLOW_READ", "Could not read team workflow")
		return
	}
	envelope.WriteJSON(w, http.StatusOK, run)
}

func (c *ConversationsController) startTeamWorkflow(w http.ResponseWriter, r *http.Request) {
	svc, ok := c.teamService(w, r, "")
	if !ok {
		return
	}
	var req chatsvc.TeamWorkflowRequest
	if !decodeConversationBody(w, r, &req) {
		return
	}
	run, err := svc.StartTeamWorkflow(r.Context(), domain.ProjectID(chi.URLParam(r, "id")), req)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusAccepted, run)
}

func (c *ConversationsController) cancelTeamWorkflow(w http.ResponseWriter, r *http.Request) {
	svc, ok := c.teamService(w, r, "")
	if !ok {
		return
	}
	var req TeamWorkflowCancelRequest
	if !decodeConversationBody(w, r, &req) {
		return
	}
	run, err := svc.CancelTeamWorkflow(r.Context(), domain.ProjectID(chi.URLParam(r, "id")), req.ID)
	if err != nil {
		envelope.WriteError(w, r, err)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, run)
}

func (c *ConversationsController) teamKnowledge(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "sessionId")
	svc, ok := c.teamService(w, r, id)
	if !ok {
		return
	}
	graph, err := svc.TeamKnowledge(r.Context(), domain.SessionID(id))
	if err != nil {
		writeConversationErrorWithCode(w, r, err, "TEAM_KNOWLEDGE_READ", "Local team knowledge unavailable")
		return
	}
	envelope.WriteJSON(w, http.StatusOK, graph)
}

func (c *ConversationsController) probeTeamKnowledge(w http.ResponseWriter, r *http.Request) {
	if _, ok := c.teamService(w, r, ""); !ok {
		return
	}
	svc, ok := c.Svc.(interface {
		ProbeTeamKnowledge(context.Context, domain.SessionID) (ports.TeamKnowledgeProbe, error)
	})
	if !ok {
		apispec.NotImplemented(w, r, r.Method, r.URL.Path)
		return
	}
	result, err := svc.ProbeTeamKnowledge(r.Context(), domain.SessionID(chi.URLParam(r, "sessionId")))
	if err != nil {
		writeConversationErrorWithCode(w, r, err, "TEAM_KNOWLEDGE_PROBE", "Could not probe the current native chat")
		return
	}
	envelope.WriteJSON(w, http.StatusOK, result)
}

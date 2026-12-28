package controllers

import (
	"context"
	"github.com/aoagents/agent-orchestrator/backend/internal/access"
	"github.com/aoagents/agent-orchestrator/backend/internal/caller"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/requestscope"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestTeamKnowledgeProbeRequiresLocalHuman(t *testing.T) {
	for name, ctx := range map[string]context.Context{
		"agent": caller.With(t.Context(), "ao-1"),
		"LAN":   requestscope.WithLAN(t.Context()),
		"grant": access.WithCaller(t.Context(), access.Caller{Kind: access.CallerToken, Grant: &access.Grant{}}),
	} {
		t.Run(name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPost, "/api/v1/sessions/ao-1/team-knowledge/probe", nil).WithContext(ctx)
			w := httptest.NewRecorder()
			(&ConversationsController{}).probeTeamKnowledge(w, req)
			if w.Code != http.StatusForbidden {
				t.Fatalf("status=%d", w.Code)
			}
		})
	}
}

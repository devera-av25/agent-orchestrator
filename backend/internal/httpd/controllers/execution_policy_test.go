package controllers

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/caller"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/requestscope"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/executionpolicy"
)

func TestExecutionPolicyLocalOnlyAndRestart(t *testing.T) {
	dir := t.TempDir()
	call := func(ctx context.Context, req executionpolicy.Request) *httptest.ResponseRecorder {
		body, _ := json.Marshal(req)
		w := httptest.NewRecorder()
		r := httptest.NewRequest(http.MethodPost, "/settings/execution-policy", bytes.NewReader(body)).WithContext(ctx)
		(&SettingsController{DataDir: dir}).executionPolicy(w, r)
		return w
	}
	ctx := context.Background()
	for _, denied := range []context.Context{caller.With(ctx, "agent-token"), requestscope.WithLAN(ctx)} {
		if w := call(denied, executionpolicy.Request{}); w.Code != 403 {
			t.Fatalf("unauthorized: %d", w.Code)
		}
	}
	provider := "codex"
	req := executionpolicy.Request{ProjectID: "p", MemberID: "m", Legacy: executionpolicy.Layers{Workforce: executionpolicy.Policy{Provider: &provider}}}
	w := call(ctx, req)
	var out executionpolicy.Response
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &out) != nil || out.Effective.Provider == nil || *out.Effective.Provider != "codex" {
		t.Fatalf("resolve: %d %s", w.Code, w.Body)
	}
	w = call(ctx, executionpolicy.Request{ProjectID: "p", MemberID: "m"})
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &out) != nil || out.Effective.Provider == nil || *out.Effective.Provider != "codex" {
		t.Fatalf("restart: %d %s", w.Code, w.Body)
	}
}

func TestExecutionRouteLocalOnlyAndAdvertisedChoices(t *testing.T) {
	c := &SettingsController{DataDir: t.TempDir()}
	call := func(ctx context.Context, req executionpolicy.RouteRequest) *httptest.ResponseRecorder {
		body, _ := json.Marshal(req)
		w := httptest.NewRecorder()
		r := httptest.NewRequest(http.MethodPost, "/settings/execution-route", bytes.NewReader(body)).WithContext(ctx)
		c.executionRoute(w, r)
		return w
	}
	ctx := context.Background()
	req := executionpolicy.RouteRequest{Provider: "codex", Text: "Review", Models: []executionpolicy.Model{{ID: "full", Efforts: []string{"high"}}}}
	for _, denied := range []context.Context{caller.With(ctx, "agent-token"), requestscope.WithLAN(ctx)} {
		if w := call(denied, req); w.Code != 403 {
			t.Fatalf("unauthorized: %d", w.Code)
		}
	}
	w := call(ctx, req)
	var got executionpolicy.Route
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &got) != nil || got.Model != "full" || got.Effort != "high" {
		t.Fatalf("route: %d %s", w.Code, w.Body)
	}
	impossible := "unknown"
	req.Policy.Effort = &impossible
	if w = call(ctx, req); w.Code != 400 {
		t.Fatalf("unsupported effort: %d", w.Code)
	}
}

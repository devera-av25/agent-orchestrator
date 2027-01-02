package controllers

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/access"
	"github.com/aoagents/agent-orchestrator/backend/internal/caller"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/requestscope"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/apiproviders"
	"github.com/aoagents/agent-orchestrator/backend/internal/teamidentity"
)

func TestAPIProviderRegistryLocalEmpty(t *testing.T) {
	c := SettingsController{DataDir: t.TempDir()}
	rec := httptest.NewRecorder()
	c.apiProviders(rec, httptest.NewRequest(http.MethodGet, "/settings/api-providers", nil))
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"providers":[]`) {
		t.Fatal(rec.Code, rec.Body.String())
	}
}
func TestAPIProviderRegistryNoDataDirectory(t *testing.T) {
	c := SettingsController{}
	rec := httptest.NewRecorder()
	c.apiProviders(rec, httptest.NewRequest(http.MethodGet, "/settings/api-providers", nil))
	if rec.Code != 503 {
		t.Fatal(rec.Code)
	}
}

func TestAPIProviderRegistryMigrationRequiresLocalCaller(t *testing.T) {
	c := SettingsController{DataDir: t.TempDir()}
	const key = "fixture-legacy-direct-secret"
	raw := []byte(`{"providers":[{"id":"deepseek","name":"DeepSeek","baseUrl":"https://api.deepseek.com","protocol":"openai-chat","enabled":true,"apiKey":"` + key + `"}],"receipts":[]}`)
	registry := filepath.Join(c.DataDir, "api-providers.json")
	if err := os.WriteFile(registry, raw, 0600); err != nil {
		t.Fatal(err)
	}
	for _, ctx := range []context.Context{caller.With(t.Context(), "agent-token"), requestscope.WithLAN(t.Context()), access.WithCaller(t.Context(), access.Caller{Kind: access.CallerToken, Grant: &access.Grant{}})} {
		for _, method := range []string{http.MethodGet, http.MethodPut} {
			rec := httptest.NewRecorder()
			c.apiProviders(rec, httptest.NewRequest(method, "/settings/api-providers", nil).WithContext(ctx))
			if rec.Code != http.StatusForbidden || strings.Contains(rec.Body.String(), key) {
				t.Fatal("non-local caller accessed the registry")
			}
		}
		rec := httptest.NewRecorder()
		c.disableAPIProvider(rec, httptest.NewRequest(http.MethodPost, "/settings/api-providers/disable", nil).WithContext(ctx))
		if rec.Code != http.StatusForbidden || strings.Contains(rec.Body.String(), key) {
			t.Fatal("non-local caller accessed disable")
		}
	}
	data, err := os.ReadFile(registry)
	if err != nil || string(data) != string(raw) {
		t.Fatal("denied caller changed legacy registry")
	}
	if _, err := os.Stat(filepath.Join(c.DataDir, "api-provider-credentials.json")); !os.IsNotExist(err) {
		t.Fatal("denied caller triggered migration")
	}
	for range 2 {
		rec := httptest.NewRecorder()
		c.apiProviders(rec, httptest.NewRequest(http.MethodGet, "/settings/api-providers", nil))
		if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "deepseek") ||
			strings.Contains(rec.Body.String(), key) || strings.Contains(rec.Body.String(), "credentialRef") {
			t.Fatal("local registry did not migrate or exposed a secret")
		}
	}
	data, err = os.ReadFile(registry)
	if err != nil || strings.Contains(string(data), key) || strings.Contains(string(data), `"apiKey"`) {
		t.Fatal("migrated registry still contains the credential")
	}
}

func TestAPIProviderBusyError(t *testing.T) {
	rec := httptest.NewRecorder()
	apiProviderError(rec, httptest.NewRequest(http.MethodPost, "/projects/p/api-team-messages", nil), apiproviders.ErrBusy)
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "API_PROVIDER_BUSY") || !strings.Contains(rec.Body.String(), apiproviders.ErrBusy.Error()) {
		t.Fatal(rec.Code, rec.Body.String())
	}
}

func TestTeamContinuityHTTPError(t *testing.T) {
	for _, write := range []func(http.ResponseWriter, *http.Request, error){apiProviderError, writeConversationError} {
		rec := httptest.NewRecorder()
		write(rec, httptest.NewRequest(http.MethodPost, "/fixture", nil), teamidentity.ErrContinuity)
		if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "TEAM_CONTINUITY_UNAVAILABLE") {
			t.Fatal(rec.Code, rec.Body.String())
		}
	}
}

func TestTeamTransportAdmissionHTTPError(t *testing.T) {
	for _, write := range []func(http.ResponseWriter, *http.Request, error){apiProviderError, writeConversationError} {
		for _, tc := range []struct {
			err   error
			code  int
			label string
		}{
			{teamidentity.ErrTransportBusy, http.StatusConflict, "TEAM_TRANSPORT_BUSY"},
			{teamidentity.ErrAdmissionUnavailable, http.StatusServiceUnavailable, "TEAM_ADMISSION_UNAVAILABLE"},
		} {
			rec := httptest.NewRecorder()
			write(rec, httptest.NewRequest(http.MethodPost, "/fixture", nil), tc.err)
			if rec.Code != tc.code || !strings.Contains(rec.Body.String(), tc.label) {
				t.Fatal(rec.Code, rec.Body.String())
			}
		}
	}
}

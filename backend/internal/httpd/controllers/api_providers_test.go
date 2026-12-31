package controllers

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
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

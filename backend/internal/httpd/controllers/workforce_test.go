package controllers

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/caller"
)

func TestWorkforcePersistentRevisionAndLocalOnly(t *testing.T) {
	dir := t.TempDir()
	request := func(c *SettingsController, method string, body []byte) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		c.workforce(w, httptest.NewRequest(method, "/settings/workforce", bytes.NewReader(body)))
		return w
	}
	c := &SettingsController{DataDir: dir}
	res := request(c, http.MethodGet, nil)
	var roster Workforce
	if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &roster) != nil || len(roster.Members) < 15 {
		t.Fatalf("default roster: %d %s", res.Code, res.Body)
	}
	original := roster.Revision
	roster.Members[0].Instructions = "Global fixture"
	body, _ := json.Marshal(roster)
	res = request(c, http.MethodPut, body)
	if res.Code != 200 {
		t.Fatalf("save: %d %s", res.Code, res.Body)
	}
	res = request(&SettingsController{DataDir: dir}, http.MethodGet, nil)
	if json.Unmarshal(res.Body.Bytes(), &roster) != nil || roster.Revision == original || roster.Members[0].Instructions != "Global fixture" {
		t.Fatalf("restart: %s", res.Body)
	}
	if res = request(c, http.MethodPut, body); res.Code != 409 {
		t.Fatalf("stale write: %d", res.Code)
	}
	info, err := os.Stat(filepath.Join(dir, "workforce.json"))
	if err != nil || info.Mode().Perm()&0077 != 0 {
		t.Fatalf("private roster: %v %v", info, err)
	}
	roster.Members = append(roster.Members, roster.Members[0])
	body, _ = json.Marshal(roster)
	if res = request(c, http.MethodPut, body); res.Code != 400 {
		t.Fatalf("invalid roster: %d", res.Code)
	}
	req := httptest.NewRequest(http.MethodGet, "/settings/workforce", nil)
	w := httptest.NewRecorder()
	c.workforce(w, req.WithContext(caller.With(req.Context(), "agent-1")))
	if w.Code != 403 {
		t.Fatalf("agent access: %d", w.Code)
	}
}

package executionpolicy

import (
	"errors"
	"testing"
)

func TestMeteredRouteCapabilityAndLockMatrix(t *testing.T) {
	models := []MeteredModel{
		{Model: Model{ID: "text-only", Efforts: []string{"none"}}},
		{Model: Model{ID: "deepseek-flash", Efforts: []string{"none", "low", "high"}}, RepositoryTools: true},
		{Model: Model{ID: "deepseek-v4-pro", Efforts: []string{"none", "high", "max"}}, RepositoryTools: true},
	}
	for _, tc := range []struct {
		name                          string
		text, account, model, effort  string
		deepseek, repository, consent bool
		wantModel, wantEffort         string
		wantErr                       error
	}{
		{"ordinary", "hello", "", "", "", true, false, true, "deepseek-flash", "none", nil},
		{"complex", "review architecture", "", "", "", true, false, true, "deepseek-v4-pro", "high", nil},
		{"effort lock independently selects model", "hello", "", "", "max", true, false, true, "deepseek-v4-pro", "max", nil},
		{"model lock independent of effort", "review", "", "deepseek-flash", "", true, false, true, "deepseek-flash", "high", nil},
		{"both locked", "review", "codex", "deepseek-flash", "low", true, false, true, "deepseek-flash", "low", nil},
		{"exact effort only", "review", "", "", "HIGH", true, false, true, "", "", ErrNoRoute},
		{"incompatible locks", "hello", "", "deepseek-flash", "max", true, false, true, "", "", ErrNoRoute},
		{"missing advertised model", "hello", "", "missing", "", true, false, true, "", "", ErrNoRoute},
		{"capability before model selection", "hello", "", "", "", true, true, true, "deepseek-flash", "none", nil},
		{"repository cannot use text-only lock", "hello", "", "text-only", "", true, true, true, "", "", ErrNoRoute},
		{"generic ignores spoofed reasoning metadata", "review", "", "", "", false, false, true, "text-only", "", nil},
		{"generic rejects reasoning lock", "review", "", "", "high", false, false, true, "", "", ErrNoRoute},
		{"generic cannot use spoofed tool capability", "review", "", "deepseek-flash", "", false, true, true, "", "", ErrNoRoute},
		{"account lock cannot cross accounts", "hello", "another-account", "", "", true, false, true, "", "", ErrNoRoute},
		{"native-like account ID is not paid consent", "hello", "codex", "", "", true, false, false, "", "", ErrInvalid},
		{"handoff excluded from task ranking", "hello\n\n[AO continuity context v1]\nreview architecture", "", "", "", true, false, true, "deepseek-flash", "none", nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r, err := (MeteredRouteRequest{AccountID: "codex", RequestedAccount: tc.account, ModelLock: tc.model, EffortLock: tc.effort,
				Text: tc.text, AllowMetered: tc.consent, DeepSeek: tc.deepseek, RequireRepositoryTools: tc.repository, Models: models}).Resolve()
			if !errors.Is(err, tc.wantErr) || r.Model != tc.wantModel || r.Effort != tc.wantEffort {
				t.Fatalf("route=%+v err=%v; want %q %q %v", r, err, tc.wantModel, tc.wantEffort, tc.wantErr)
			}
		})
	}
}

func TestNativeAndMeteredCatalogIsolation(t *testing.T) {
	native := RouteRequest{Provider: "codex", Models: []Model{{ID: "default"}}, Text: "Hi"}
	r, err := native.Resolve()
	if err != nil || r.Model != "default" {
		t.Fatalf("native default unavailable: %+v %v", r, err)
	}
	if _, err := (MeteredRouteRequest{AccountID: "codex", AllowMetered: true}).Resolve(); !errors.Is(err, ErrNoRoute) {
		t.Fatalf("native default leaked into a direct route: %v", err)
	}
	// An explicitly advertised literal model ID is different from a
	// synthetic native fallback. No name can grant metered consent.
	metered := MeteredRouteRequest{AccountID: "codex", AllowMetered: true, Models: []MeteredModel{{Model: Model{ID: "default"}}}}
	r, err = metered.Resolve()
	if err != nil || r.Model != "default" {
		t.Fatalf("advertised API model unavailable: %+v %v", r, err)
	}
	native.Provider = "custom-api-account"
	if _, err := native.Resolve(); !errors.Is(err, ErrInvalid) {
		t.Fatalf("direct account accepted by native resolver: %v", err)
	}
}

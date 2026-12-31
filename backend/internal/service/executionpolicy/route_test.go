package executionpolicy

import (
	"errors"
	"testing"
)

func TestRouteDynamicAndIndependentLocks(t *testing.T) {
	models := []Model{{ID: "full", Default: true, Efforts: []string{"low", "medium", "HIGH"}}, {ID: "full-mini", Efforts: []string{"low", "high"}}, {ID: "plain"}}
	cases := []struct {
		name, text    string
		policy        Policy
		model, effort string
		fail          bool
	}{
		{"simple", "Say hello", Policy{}, "full-mini", "low", false},
		{"complex", "Implement migration", Policy{}, "full", "HIGH", false},
		{"standard", "Could you help?", Policy{}, "full", "medium", false},
		{"locked model", "Implement migration", Policy{Model: &ModelLock{"codex", "full-mini"}}, "full-mini", "high", false},
		{"locked effort", "Say hello", Policy{Effort: ptr("medium")}, "full", "medium", false},
		{"both", "Implement migration", Policy{Model: &ModelLock{"codex", "full-mini"}, Effort: ptr("low")}, "full-mini", "low", false},
		{"no effort", "Review", Policy{Model: &ModelLock{"codex", "plain"}}, "plain", "", false},
		{"unsupported model", "Hi", Policy{Model: &ModelLock{"codex", "absent"}}, "", "", true},
		{"unsupported effort", "Hi", Policy{Effort: ptr("max")}, "", "", true},
		{"cross-provider", "Hi", Policy{Provider: ptr("agy")}, "", "", true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r, err := (RouteRequest{Provider: "codex", Text: tc.text, Models: models, CurrentModel: "full", Policy: tc.policy}).Resolve()
			if tc.fail {
				if !errors.Is(err, ErrNoRoute) {
					t.Fatalf("expected no route: %v", err)
				}
				return
			}
			if err != nil || r.Model != tc.model || r.Effort != tc.effort {
				t.Fatalf("route=%+v err=%v", r, err)
			}
		})
	}
}
func TestRouteUsesOnlyAdvertisedVariantsAndDefault(t *testing.T) {
	models := []Model{{ID: "gemini-pro-high"}, {ID: "gemini-pro-low"}}
	r, err := (RouteRequest{Provider: "agy", Text: "Hi", Models: models}).Resolve()
	if err != nil || r.Model != "gemini-pro-low" || r.Effort != "" {
		t.Fatalf("variant: %+v %v", r, err)
	}
	r, err = (RouteRequest{Provider: "claude", Text: "Review", Models: []Model{{ID: "default"}}}).Resolve()
	if err != nil || r.Model != "default" || r.Effort != "" {
		t.Fatalf("default: %+v %v", r, err)
	}
	if _, err = (RouteRequest{Provider: "claude", Models: []Model{{ID: "default"}}, Policy: Policy{Effort: ptr("high")}}).Resolve(); !errors.Is(err, ErrNoRoute) {
		t.Fatalf("unadvertised effort: %v", err)
	}
}

package executionpolicy

import (
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func ptr(s string) *string { return &s }
func TestResolveMigrationPrecedenceRestart(t *testing.T) {
	dir := t.TempDir()
	req := Request{ProjectID: "p", MemberID: "m", Legacy: Layers{
		Workforce: Policy{Provider: ptr("codex"), Model: &ModelLock{Provider: "codex", ID: "full"}, Effort: ptr("high")},
		Member:    Policy{Effort: ptr("low")},
		Project:   Policy{Model: &ModelLock{}},
	}, Message: Policy{Effort: ptr("")}}
	got, err := Resolve(dir, req)
	if err != nil || got.Conflict || !reflect.DeepEqual(got.Effective, Policy{Provider: ptr("codex")}) {
		t.Fatalf("resolution: %#v %v", got, err)
	}
	info, err := os.Stat(filepath.Join(dir, "team-execution-policy.json"))
	if err != nil || info.Mode().Perm() != 0600 {
		t.Fatalf("private file: %v %v", info, err)
	}
	// A fresh caller (no local storage) recovers the persisted scopes.
	fresh := Request{ProjectID: "p", MemberID: "m"}
	got, err = Resolve(dir, fresh)
	if err != nil || !reflect.DeepEqual(got.Effective, Policy{Provider: ptr("codex"), Effort: ptr("low")}) {
		t.Fatalf("restart: %#v %v", got, err)
	}
	stale := got.Revision
	fresh.Edit = &Edit{Scope: "project", Revision: got.Revision, Policy: Policy{Provider: ptr("agy")}}
	got, err = Resolve(dir, fresh)
	if err != nil || !got.Conflict {
		t.Fatalf("cross provider conflict: %#v %v", got, err)
	}
	fresh.Edit.Revision = stale
	if _, err = Resolve(dir, fresh); !errors.Is(err, ErrConflict) {
		t.Fatalf("stale write: %v", err)
	}
	fresh.Edit = &Edit{Scope: "project", Revision: got.Revision, Policy: Policy{}}
	got, err = Resolve(dir, fresh)
	if err != nil || got.Conflict || got.Effective.Model == nil || got.Effective.Model.ID != "full" {
		t.Fatalf("reset: %#v %v", got, err)
	}
	req.Message = Policy{}
	req.Legacy.Project = Policy{Provider: ptr("agy")}
	got, err = Resolve(dir, req)
	if err != nil || got.Conflict || got.Effective.Model == nil || got.Effective.Model.ID != "full" {
		t.Fatalf("stale legacy resurrected: %#v %v", got, err)
	}
	other, err := Resolve(dir, Request{ProjectID: "other", MemberID: "other"})
	if err != nil || !reflect.DeepEqual(other.Effective, req.Legacy.Workforce) {
		t.Fatalf("isolation: %#v %v", other, err)
	}
}
func TestInvalidPolicyFailsClosed(t *testing.T) {
	dir := t.TempDir()
	for _, p := range []Policy{{Provider: ptr("paid-api")}, {Model: &ModelLock{Provider: "codex", ID: "default"}}, {Model: &ModelLock{Provider: "", ID: "x"}}, {Effort: ptr("high\n")}} {
		if _, err := Resolve(dir, Request{Message: p}); !errors.Is(err, ErrInvalid) {
			t.Fatalf("invalid policy accepted: %v", err)
		}
	}
	if err := os.WriteFile(filepath.Join(dir, "team-execution-policy.json"), []byte("not json"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := Resolve(dir, Request{}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("corrupt store unlocked: %v", err)
	}
}

func TestEmptyRendererCannotClaimAnotherRenderersLegacyScope(t *testing.T) {
	dir := t.TempDir()
	req := Request{ProjectID: "p", MemberID: "m"}
	if _, err := Resolve(dir, req); err != nil {
		t.Fatal(err)
	}
	req.Legacy.Project = Policy{Effort: ptr("high")}
	req.LegacyPresent.Project = true
	got, err := Resolve(dir, req)
	if err != nil || got.Effective.Effort == nil || *got.Effective.Effort != "high" {
		t.Fatalf("legacy lost: %#v %v", got, err)
	}
	req.Edit = &Edit{Scope: "project", Revision: got.Revision, Policy: Policy{}}
	if _, err = Resolve(dir, req); err != nil {
		t.Fatal(err)
	}
	req.Edit = nil
	got, err = Resolve(dir, req)
	if err != nil || got.Effective.Effort != nil {
		t.Fatalf("reset resurrected: %#v %v", got, err)
	}
}

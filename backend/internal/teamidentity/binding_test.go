package teamidentity

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestTeamBindingIsImmutableAndScoped(t *testing.T) {
	dir := t.TempDir()
	stamp := time.Now()
	member := "a1111111-1111-4111-8111-111111111111"
	if err := Bind(dir, "project", "session", stamp, member); err != nil {
		t.Fatal(err)
	}
	if err := Bind(dir, "project", "session", stamp, "b2222222-2222-4222-8222-222222222222"); err == nil {
		t.Fatal("rebound identity")
	}
	if got, err := Read(dir, "project", "session", stamp); err != nil || got != member {
		t.Fatalf("binding %q %v", got, err)
	}
	if got, err := Read(dir, "other", "session", stamp); err != nil || got != "" {
		t.Fatalf("cross project binding %q %v", got, err)
	}
	if got, err := Read(dir, "project", "session", stamp.Add(time.Second)); err != nil || got != "" {
		t.Fatalf("reused session binding %q %v", got, err)
	}
	other := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "local-memory", "projects", Key("bad")), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(other, filepath.Join(dir, "local-memory", "projects", Key("bad"), "assignments")); err != nil {
		t.Skip(err)
	}
	if err := Bind(dir, "bad", "session", stamp, member); err == nil {
		t.Fatal("symlink assignment accepted")
	}
}

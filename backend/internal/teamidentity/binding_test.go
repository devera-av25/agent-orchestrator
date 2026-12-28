package teamidentity

import (
	"encoding/json"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"os"
	"path/filepath"
	"strings"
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

func TestTeamKnowledgeIsScoped(t *testing.T) {
	root := t.TempDir()
	const own = "a1111111-1111-4111-8111-111111111111"
	const other = "a2222222-2222-4222-8222-222222222222"
	project := domain.ProjectRecord{ID: "p", Config: domain.ProjectConfig{TeamMembers: []domain.TeamMember{{ID: own, Name: "Architect", Role: "Plan"}, {ID: other, Name: "QA", Role: "Review"}}}}
	session := domain.SessionRecord{ID: "s", ProjectID: "p"}
	base := filepath.Join(root, "local-memory", "projects", Key("p"))
	for path, text := range map[string]string{"shared": "shared-note", "members/" + Key(own): "own-note", "members/" + Key(other): "private-other-note", "sessions/" + Key("s"): "session-note"} {
		dir := filepath.Join(base, path)
		if err := os.MkdirAll(dir, 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "MEMORY.md"), []byte(text), 0600); err != nil {
			t.Fatal(err)
		}
	}
	graph, err := ReadKnowledge(root, project, session, own)
	if err != nil {
		t.Fatal(err)
	}
	b, err := json.Marshal(graph)
	if err != nil {
		t.Fatal(err)
	}
	for _, text := range []string{"shared-note", "own-note", "session-note"} {
		if !strings.Contains(string(b), text) {
			t.Fatalf("missing %s", text)
		}
	}
	if strings.Contains(string(b), "private-other-note") {
		t.Fatal("other member's memory exposed")
	}
	if err := os.Remove(filepath.Join(base, "shared", "MEMORY.md")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(base, "members", Key(other), "MEMORY.md"), filepath.Join(base, "shared", "MEMORY.md")); err != nil {
		t.Skip(err)
	}
	if _, err := ReadKnowledge(root, project, session, own); err == nil {
		t.Fatal("symlink followed")
	}
}

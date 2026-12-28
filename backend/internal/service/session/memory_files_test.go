package session

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/teamidentity"
)

func memoryFixture(t *testing.T) (*Service, string, string, string) {
	t.Helper()
	base := t.TempDir()
	projectRepo := filepath.Join(base, "repo")
	workspace := filepath.Join(base, "worktrees", "s")
	artifacts := filepath.Join(base, "artifacts", "s")
	claudeConfig := filepath.Join(base, "claude-config")
	projectMemory := filepath.Join(claudeConfig, "projects", claudeProjectKey(projectRepo), "memory")
	worktreeMemory := filepath.Join(claudeConfig, "projects", claudeProjectKey(workspace), "memory")
	otherProjectMemory := filepath.Join(claudeConfig, "projects", claudeProjectKey(filepath.Join(base, "other-repo")), "memory")

	for _, dir := range []string{projectRepo, workspace, artifacts, projectMemory, worktreeMemory, otherProjectMemory} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(projectMemory, "no-artifacts-use-repo.md"), []byte("# Rule\nUse repo.\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(worktreeMemory, "worktree-note.md"), []byte("wt note\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(filepath.Dir(projectMemory), "transcript.jsonl"), []byte("{}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(otherProjectMemory, "secret.md"), []byte("other\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	t.Setenv("CLAUDE_CONFIG_DIR", claudeConfig)

	st := newFakeStore()
	st.projects["proj-1"] = domain.ProjectRecord{
		ID:   "proj-1",
		Path: projectRepo,
	}
	st.sessions["ao-1"] = domain.SessionRecord{
		ID:        "ao-1",
		ProjectID: "proj-1",
		Metadata:  domain.SessionMetadata{WorkspacePath: workspace, ArtifactDir: artifacts},
	}
	return &Service{store: st}, projectMemory, worktreeMemory, claudeConfig
}

func TestResolveWorkspacePathClassifiesMemoryFiles(t *testing.T) {
	svc, projectMemory, worktreeMemory, claudeConfig := memoryFixture(t)
	outside := t.TempDir()
	if err := os.WriteFile(filepath.Join(outside, "escape.md"), []byte("secret\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(projectMemory, "escape-link")); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}

	cases := []struct {
		name     string
		path     string
		wantKind WorkspacePathKind
		wantPath string
	}{
		{"project-level memory file", filepath.Join(projectMemory, "no-artifacts-use-repo.md"), WorkspacePathKindMemory, "no-artifacts-use-repo.md"},
		{"worktree-level memory file", filepath.Join(worktreeMemory, "worktree-note.md"), WorkspacePathKindMemory, "worktree-note.md"},
		{"transcript outside memory subdir", filepath.Join(filepath.Dir(projectMemory), "transcript.jsonl"), WorkspacePathKindOutside, ""},
		{"other project's memory file", filepath.Join(claudeConfig, "projects", claudeProjectKey(filepath.Join(filepath.Dir(claudeConfig), "other-repo")), "memory", "secret.md"), WorkspacePathKindOutside, ""},
		{"symlink escaping memory dir", filepath.Join(projectMemory, "escape-link", "escape.md"), WorkspacePathKindOutside, ""},
		{"memory directory itself", projectMemory, WorkspacePathKindOutside, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := svc.ResolveWorkspacePath(context.Background(), "ao-1", tc.path)
			if err != nil {
				t.Fatal(err)
			}
			if got.Kind != tc.wantKind || got.Path != tc.wantPath {
				t.Fatalf("ResolveWorkspacePath(%q) = {%s %q}, want {%s %q}", tc.path, got.Kind, got.Path, tc.wantKind, tc.wantPath)
			}
		})
	}
}

func TestGetAndUpdateMemoryFile(t *testing.T) {
	svc, projectMemory, worktreeMemory, _ := memoryFixture(t)
	if err := os.WriteFile(filepath.Join(projectMemory, "MEMORY.md"), []byte("project memory\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(worktreeMemory, "MEMORY.md"), []byte("worktree memory\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	projRes, err := svc.ResolveWorkspacePath(context.Background(), "ao-1", filepath.Join(projectMemory, "MEMORY.md"))
	if err != nil {
		t.Fatalf("ResolveWorkspacePath project MEMORY.md: %v", err)
	}
	wtRes, err := svc.ResolveWorkspacePath(context.Background(), "ao-1", filepath.Join(worktreeMemory, "MEMORY.md"))
	if err != nil {
		t.Fatalf("ResolveWorkspacePath worktree MEMORY.md: %v", err)
	}
	if projRes.RootID == "" || wtRes.RootID == "" || projRes.RootID == wtRes.RootID {
		t.Fatalf("expected distinct non-empty root IDs, got project=%q worktree=%q", projRes.RootID, wtRes.RootID)
	}
	wtSameName, err := svc.GetMemoryFile(context.Background(), "ao-1", "MEMORY.md", wtRes.RootID)
	if err != nil {
		t.Fatalf("GetMemoryFile worktree MEMORY.md: %v", err)
	}
	if wtSameName.Content != "worktree memory\n" {
		t.Fatalf("worktree MEMORY.md content = %q, want %q", wtSameName.Content, "worktree memory\n")
	}

	detail, err := svc.GetMemoryFile(context.Background(), "ao-1", "no-artifacts-use-repo.md", projRes.RootID)
	if err != nil {
		t.Fatalf("GetMemoryFile project memory: %v", err)
	}
	if detail.Content != "# Rule\nUse repo.\n" || detail.Status != WorkspaceFileUnmodified || !detail.Editable || detail.FileFingerprint == "" {
		t.Fatalf("unexpected detail: %+v", detail)
	}

	wtDetail, err := svc.GetMemoryFile(context.Background(), "ao-1", "worktree-note.md", "")
	if err != nil {
		t.Fatalf("GetMemoryFile worktree memory: %v", err)
	}
	if wtDetail.Content != "wt note\n" {
		t.Fatalf("worktree memory content = %q, want %q", wtDetail.Content, "wt note\n")
	}

	// Update with stale fingerprint fails with conflict.
	_, err = svc.UpdateMemoryFile(context.Background(), "ao-1", UpdateWorkspaceFileInput{
		Path:                    "no-artifacts-use-repo.md",
		Content:                 "# Updated\n",
		ExpectedFileFingerprint: "wrong-fingerprint",
	}, projRes.RootID)
	assertAPIErrorCode(t, err, "WORKSPACE_FILE_STALE")

	// Update with matching fingerprint succeeds and writes to disk.
	updated, err := svc.UpdateMemoryFile(context.Background(), "ao-1", UpdateWorkspaceFileInput{
		Path:                    "no-artifacts-use-repo.md",
		Content:                 "# Updated\nUse repo only.\n",
		ExpectedFileFingerprint: detail.FileFingerprint,
	}, projRes.RootID)
	if err != nil {
		t.Fatalf("UpdateMemoryFile: %v", err)
	}
	if updated.Content != "# Updated\nUse repo only.\n" || updated.FileFingerprint == detail.FileFingerprint {
		t.Fatalf("unexpected updated detail: %+v", updated)
	}
	onDisk, err := os.ReadFile(filepath.Join(projectMemory, "no-artifacts-use-repo.md"))
	if err != nil {
		t.Fatal(err)
	}
	if string(onDisk) != "# Updated\nUse repo only.\n" {
		t.Fatalf("disk content = %q", string(onDisk))
	}

	// Traversal, unknown rootId, and missing files are rejected.
	_, err = svc.GetMemoryFile(context.Background(), "ao-1", "../transcript.jsonl", "")
	assertAPIErrorCode(t, err, "INVALID_WORKSPACE_PATH")
	_, err = svc.GetMemoryFile(context.Background(), "ao-1", "missing.md", "")
	assertAPIErrorCode(t, err, "MEMORY_FILE_NOT_FOUND")
	_, err = svc.GetMemoryFile(context.Background(), "ao-1", "MEMORY.md", "unknown-root-id")
	assertAPIErrorCode(t, err, "MEMORY_FILE_NOT_FOUND")
}

func TestResolveWorkspacePathRejectsSymlinkedMemoryRoot(t *testing.T) {
	base := t.TempDir()
	projectRepo := filepath.Join(base, "repo")
	workspace := filepath.Join(base, "worktrees", "s")
	claudeConfig := filepath.Join(base, "claude-config")
	projectDir := filepath.Join(claudeConfig, "projects", claudeProjectKey(projectRepo))
	otherMemory := filepath.Join(claudeConfig, "projects", claudeProjectKey(filepath.Join(base, "other-repo")), "memory")

	for _, dir := range []string{projectRepo, workspace, projectDir, otherMemory} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(otherMemory, "secret.md"), []byte("secret\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	symlinkedMemory := filepath.Join(projectDir, "memory")
	if err := os.Symlink(otherMemory, symlinkedMemory); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}

	t.Setenv("CLAUDE_CONFIG_DIR", claudeConfig)
	st := newFakeStore()
	st.projects["proj-1"] = domain.ProjectRecord{ID: "proj-1", Path: projectRepo}
	st.sessions["ao-1"] = domain.SessionRecord{ID: "ao-1", ProjectID: "proj-1", Metadata: domain.SessionMetadata{WorkspacePath: workspace}}
	svc := &Service{store: st}

	got, err := svc.ResolveWorkspacePath(context.Background(), "ao-1", filepath.Join(otherMemory, "secret.md"))
	if err != nil {
		t.Fatal(err)
	}
	if got.Kind != WorkspacePathKindOutside {
		t.Fatalf("symlinked memory root target resolved as %s, want outside", got.Kind)
	}
	_, err = svc.GetMemoryFile(context.Background(), "ao-1", "secret.md", "")
	assertAPIErrorCode(t, err, "MEMORY_FILE_NOT_FOUND")
}

func TestLocalMemoryScopes(t *testing.T) {
	svc, _, _, _ := memoryFixture(t)
	svc.dataDir = t.TempDir()
	store := svc.store.(*fakeStore)
	other := store.sessions["ao-1"]
	other.ID = "ao-2"
	store.sessions["ao-2"] = other
	project := filepath.Join(svc.dataDir, "local-memory", "projects", memoryScopeKey("proj-1"))
	shared := filepath.Join(project, "shared")
	private := filepath.Join(project, "sessions", memoryScopeKey("ao-1"))
	for _, dir := range []string{shared, private} {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "MEMORY.md"), []byte("notes"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	ctx := context.Background()
	opened, err := svc.OpenLocalMemory(ctx, "ao-2", "session")
	if err != nil || opened.Kind != WorkspacePathKindMemory || opened.RootID == "" {
		t.Fatalf("provision session note: %+v %v", opened, err)
	}
	created, err := svc.GetMemoryFile(ctx, "ao-2", opened.Path, opened.RootID)
	if err != nil || created.Content != "" || !created.Editable {
		t.Fatalf("new note: %+v %v", created, err)
	}
	if _, err := svc.OpenLocalMemory(ctx, "ao-1", "../escape"); err == nil {
		t.Fatal("invalid scope accepted")
	}
	if _, err := svc.OpenLocalMemory(ctx, "ao-2", "shared"); err != nil {
		t.Fatal(err)
	}
	first, err := svc.ResolveWorkspacePath(ctx, "ao-1", filepath.Join(private, "MEMORY.md"))
	if err != nil || first.Kind != WorkspacePathKindMemory {
		t.Fatalf("own memory: %+v %v", first, err)
	}
	for _, id := range []domain.SessionID{"ao-1", "ao-2"} {
		got, err := svc.ResolveWorkspacePath(ctx, id, filepath.Join(shared, "MEMORY.md"))
		if err != nil || got.Kind != WorkspacePathKindMemory || got.RootID == first.RootID {
			t.Fatalf("shared memory: %+v %v", got, err)
		}
	}
	sharedRes, err := svc.ResolveWorkspacePath(ctx, "ao-1", filepath.Join(shared, "MEMORY.md"))
	if err != nil {
		t.Fatal(err)
	}
	sharedNote, err := svc.GetMemoryFile(ctx, "ao-1", "MEMORY.md", sharedRes.RootID)
	if err != nil || sharedNote.Content != "notes" {
		t.Fatalf("read shared: %+v %v", sharedNote, err)
	}
	_, err = svc.UpdateMemoryFile(ctx, "ao-1", UpdateWorkspaceFileInput{
		Path: "MEMORY.md", Content: "shared update", ExpectedFileFingerprint: sharedNote.FileFingerprint,
	}, sharedRes.RootID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.OpenLocalMemory(ctx, "ao-2", "shared"); err != nil {
		t.Fatal(err)
	}
	reopened := &Service{store: store, dataDir: svc.dataDir}
	sharedNote, err = reopened.GetMemoryFile(ctx, "ao-2", "MEMORY.md", sharedRes.RootID)
	if err != nil || sharedNote.Content != "shared update" {
		t.Fatalf("persisted shared note: %+v %v", sharedNote, err)
	}
	got, err := svc.ResolveWorkspacePath(ctx, "ao-2", filepath.Join(private, "MEMORY.md"))
	if err != nil || got.Kind != WorkspacePathKindOutside {
		t.Fatalf("other session memory exposed: %+v %v", got, err)
	}
	if _, err := svc.GetMemoryFile(ctx, "ao-2", "MEMORY.md", first.RootID); err == nil {
		t.Fatal("other session read private memory")
	}
	store.projects["proj-2"] = domain.ProjectRecord{ID: "proj-2", Path: t.TempDir()}
	other.ProjectID = "proj-2"
	store.sessions["ao-2"] = other
	got, err = svc.ResolveWorkspacePath(ctx, "ao-2", filepath.Join(shared, "MEMORY.md"))
	if err != nil || got.Kind != WorkspacePathKindOutside {
		t.Fatalf("other project memory exposed: %+v %v", got, err)
	}
	outside := t.TempDir()
	if err := os.WriteFile(filepath.Join(outside, "MEMORY.md"), []byte("outside"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.RemoveAll(private); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, private); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	if _, err := svc.GetMemoryFile(ctx, "ao-1", "MEMORY.md", first.RootID); err == nil {
		t.Fatal("symlink root accepted")
	}
	if _, err := svc.OpenLocalMemory(ctx, "ao-1", "session"); err == nil {
		t.Fatal("symlink root provisioned")
	}
}

func TestTeamMemberMemoryAcrossSessionsAndRename(t *testing.T) {
	svc, _, _, _ := memoryFixture(t)
	svc.dataDir = t.TempDir()
	store := svc.store.(*fakeStore)
	first := domain.TeamMember{ID: "a1111111-1111-4111-8111-111111111111", Name: "Engineer", Role: "Implement"}
	second := domain.TeamMember{ID: "b2222222-2222-4222-8222-222222222222", Name: "Reviewer", Role: "Review"}
	project := store.projects["proj-1"]
	project.Config.TeamMembers = []domain.TeamMember{first, second}
	store.projects["proj-1"] = project
	rec := store.sessions["ao-1"]
	for i, id := range []domain.SessionID{"ao-1", "ao-2", "ao-3", "ao-4"} {
		rec.ID = id
		store.sessions[id] = rec
		if i == 3 {
			continue
		}
		member := first.ID
		if i == 2 {
			member = second.ID
		}
		if err := teamidentity.Bind(svc.dataDir, rec.ProjectID, rec.ID, rec.CreatedAt, member); err != nil {
			t.Fatal(err)
		}
	}
	ctx := context.Background()
	res, err := svc.OpenLocalMemory(ctx, "ao-1", "member")
	if err != nil {
		t.Fatal(err)
	}
	file, err := svc.GetMemoryFile(ctx, "ao-1", res.Path, res.RootID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.UpdateMemoryFile(ctx, "ao-1", UpdateWorkspaceFileInput{Path: res.Path, Content: "remember", ExpectedFileFingerprint: file.FileFingerprint}, res.RootID); err != nil {
		t.Fatal(err)
	}
	first.Name, first.Archived = "Senior engineer", true
	project.Config.TeamMembers[0] = first
	store.projects["proj-1"] = project
	reopened := &Service{store: store, dataDir: svc.dataDir}
	got, err := reopened.OpenLocalMemory(ctx, "ao-2", "member")
	if err != nil || got.RootID != res.RootID {
		t.Fatalf("same agent after rename/archive: %+v %v", got, err)
	}
	file, err = reopened.GetMemoryFile(ctx, "ao-2", got.Path, got.RootID)
	if err != nil || file.Content != "remember" {
		t.Fatalf("memory: %+v %v", file, err)
	}
	for _, id := range []domain.SessionID{"ao-3", "ao-4"} {
		if _, err := reopened.GetMemoryFile(ctx, id, res.Path, res.RootID); err == nil {
			t.Fatalf("identity memory exposed to %s", id)
		}
	}
	if _, err := reopened.OpenLocalMemory(ctx, "ao-4", "member"); err == nil {
		t.Fatal("unassigned session opened identity memory")
	}
	other, err := reopened.OpenLocalMemory(ctx, "ao-3", "member")
	if err != nil || other.RootID == res.RootID {
		t.Fatalf("different agent: %+v %v", other, err)
	}
}

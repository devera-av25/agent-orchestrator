package session

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/teamidentity"
)

var claudeProjectKeyNonAlnum = regexp.MustCompile(`[^A-Za-z0-9]`)

type memoryRoot struct {
	id  string
	dir string
}

func claudeProjectKey(p string) string {
	return claudeProjectKeyNonAlnum.ReplaceAllString(filepath.Clean(p), "-")
}

func memoryRootID(dir string) string {
	canonical := filepath.Clean(dir)
	if resolved, err := resolvedFilesystemPath(canonical); err == nil && resolved != "" {
		canonical = filepath.Clean(resolved)
	}
	sum := sha256.Sum256([]byte(canonical))
	return hex.EncodeToString(sum[:8])
}

// sessionMemoryRoots returns the deduplicated agent memory directories owned by
// this session or its project in priority order, including native Claude memory
// and explicitly provisioned AO-local notes.
func (s *Service) sessionMemoryRoots(ctx context.Context, rec domain.SessionRecord) []memoryRoot {
	var project domain.ProjectRecord
	var hasProject bool
	if s.store != nil && rec.ProjectID != "" {
		if p, ok, err := s.store.GetProject(ctx, string(rec.ProjectID)); err == nil && ok {
			project = p
			hasProject = true
		}
	}

	configDirs := make([]string, 0, 3)
	seenConfig := make(map[string]struct{}, 3)
	addConfigDir := func(raw string) {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" {
			return
		}
		expanded := expandHomePath(trimmed)
		if !filepath.IsAbs(expanded) {
			return
		}
		cleaned := filepath.Clean(expanded)
		if _, ok := seenConfig[cleaned]; ok {
			return
		}
		seenConfig[cleaned] = struct{}{}
		configDirs = append(configDirs, cleaned)
	}
	if hasProject && project.Config.Env != nil {
		addConfigDir(project.Config.Env["CLAUDE_CONFIG_DIR"])
	}
	addConfigDir(os.Getenv("CLAUDE_CONFIG_DIR"))
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		addConfigDir(filepath.Join(home, ".claude"))
	}

	projectPaths := make([]string, 0, 4)
	seenPaths := make(map[string]struct{}, 4)
	addProjectPath := func(raw string) {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" {
			return
		}
		expanded := expandHomePath(trimmed)
		if !filepath.IsAbs(expanded) {
			return
		}
		cleaned := filepath.Clean(expanded)
		if _, ok := seenPaths[cleaned]; !ok {
			seenPaths[cleaned] = struct{}{}
			projectPaths = append(projectPaths, cleaned)
		}
		if resolved, err := resolvedFilesystemPath(cleaned); err == nil && resolved != "" {
			resolvedClean := filepath.Clean(resolved)
			if _, ok := seenPaths[resolvedClean]; !ok {
				seenPaths[resolvedClean] = struct{}{}
				projectPaths = append(projectPaths, resolvedClean)
			}
		}
	}

	// Priority order: main project repo first (where Claude Code stores
	// auto-memory for git worktrees), then this session's worktree, then any
	// multi-repo workspace repos and worktrees.
	if hasProject {
		addProjectPath(project.Path)
	}
	addProjectPath(rec.Metadata.WorkspacePath)
	if hasProject && strings.TrimSpace(project.Path) != "" && s.store != nil && rec.ProjectID != "" {
		if repos, err := s.store.ListWorkspaceRepos(ctx, string(rec.ProjectID)); err == nil {
			for _, repo := range repos {
				if rel := strings.TrimSpace(repo.RelativePath); rel != "" {
					addProjectPath(filepath.Join(project.Path, filepath.FromSlash(rel)))
				}
			}
		}
	}
	if s.store != nil {
		if worktrees, err := s.store.ListSessionWorktrees(ctx, rec.ID); err == nil {
			for _, wt := range worktrees {
				addProjectPath(wt.WorktreePath)
			}
		}
	}

	roots := make([]memoryRoot, 0, len(configDirs)*len(projectPaths)+2)
	seenRoots := make(map[string]struct{}, len(configDirs)*len(projectPaths))
	for _, cfgDir := range configDirs {
		for _, p := range projectPaths {
			key := claudeProjectKey(p)
			if !isValidMemoryRoot(cfgDir, key) {
				continue
			}
			dir := filepath.Join(cfgDir, "projects", key, "memory")
			id := memoryRootID(dir)
			if _, ok := seenRoots[id]; ok {
				continue
			}
			seenRoots[id] = struct{}{}
			roots = append(roots, memoryRoot{id: id, dir: dir})
		}
	}
	if hasProject {
		roots = append(roots, s.localMemoryRoots(rec, project.Config)...)
	}
	return roots
}

func memoryScopeKey(id string) string {
	sum := sha256.Sum256([]byte(id))
	return hex.EncodeToString(sum[:])
}

func localMemorySegments(rec domain.SessionRecord, scope string, memberID ...string) []string {
	base := []string{"local-memory", "projects", memoryScopeKey(string(rec.ProjectID))}
	if scope == "member" && len(memberID) > 0 {
		return append(base, "members", memoryScopeKey(memberID[0]))
	}
	if scope == "shared" {
		return append(base, "shared")
	}
	return append(base, "sessions", memoryScopeKey(string(rec.ID)))
}

func (s *Service) OpenLocalMemory(ctx context.Context, id domain.SessionID, scope string) (WorkspacePathResolution, error) {
	if scope != "shared" && scope != "session" && scope != "member" {
		return WorkspacePathResolution{}, apierr.Invalid("INVALID_MEMORY_SCOPE", "Memory scope must be shared, session or member", nil)
	}
	rec, err := s.sessionWorkspaceRecord(ctx, id)
	if err != nil {
		return WorkspacePathResolution{}, err
	}
	project, ok, err := s.sessionProject(ctx, rec)
	if err != nil {
		return WorkspacePathResolution{}, err
	}
	if !ok || !filepath.IsAbs(s.dataDir) || rec.ProjectID == "" {
		return WorkspacePathResolution{}, apierr.NotFound("MEMORY_PROJECT_NOT_FOUND", "Local project memory is not available")
	}
	memberID := ""
	if scope == "member" {
		memberID, err = teamidentity.Read(s.dataDir, rec.ProjectID, rec.ID, rec.CreatedAt)
		if err != nil {
			return WorkspacePathResolution{}, errors.Errorf("read team identity: %w", err)
		}
		if _, found := project.Config.TeamMember(memberID); !found {
			return WorkspacePathResolution{}, apierr.Invalid("TEAM_MEMBER_REQUIRED", "This session is not assigned to a team identity", nil)
		}
	}
	s.workspaceEditsMu.Lock()
	defer s.workspaceEditsMu.Unlock()

	root, err := os.OpenRoot(s.dataDir)
	if err != nil {
		return WorkspacePathResolution{}, errors.Errorf("open AO data directory: %w", err)
	}
	defer func() { _ = root.Close() }()
	rel := ""
	for _, segment := range localMemorySegments(rec, scope, memberID) {
		rel = filepath.Join(rel, segment)
		if err := root.Mkdir(rel, 0o700); err != nil && !errors.Is(err, fs.ErrExist) {
			return WorkspacePathResolution{}, errors.Errorf("create local memory directory: %w", err)
		}
		info, err := root.Lstat(rel)
		if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
			return WorkspacePathResolution{}, apierr.Invalid("INVALID_WORKSPACE_PATH", "Invalid local memory directory", nil)
		}
	}
	name := "MEMORY.md"
	note := filepath.Join(rel, name)
	file, err := root.OpenFile(note, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err == nil {
		if err := file.Close(); err != nil {
			return WorkspacePathResolution{}, errors.Errorf("close local memory note: %w", err)
		}
	} else if !errors.Is(err, fs.ErrExist) {
		return WorkspacePathResolution{}, errors.Errorf("create local memory note: %w", err)
	}
	info, err := root.Lstat(note)
	if err != nil || !info.Mode().IsRegular() {
		return WorkspacePathResolution{}, apierr.Invalid("INVALID_WORKSPACE_PATH", "Invalid local memory note", nil)
	}
	return WorkspacePathResolution{SessionID: id, Kind: WorkspacePathKindMemory, Path: name, RootID: memoryRootID(filepath.Join(s.dataDir, rel))}, nil
}

func (s *Service) localMemoryRoots(rec domain.SessionRecord, config domain.ProjectConfig) []memoryRoot {
	if !filepath.IsAbs(s.dataDir) || rec.ProjectID == "" || rec.ID == "" {
		return nil
	}
	var roots []memoryRoot
	scopes := []string{"shared", "session"}
	memberID, err := teamidentity.Read(s.dataDir, rec.ProjectID, rec.ID, rec.CreatedAt)
	if _, found := config.TeamMember(memberID); err == nil && found {
		scopes = append(scopes, "member")
	}
	for _, scope := range scopes {
		segments := localMemorySegments(rec, scope, memberID)
		dir := s.dataDir
		valid := true
		for _, segment := range segments {
			dir = filepath.Join(dir, segment)
			info, err := os.Lstat(dir)
			if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
				valid = false
				break
			}
		}
		if valid {
			roots = append(roots, memoryRoot{id: memoryRootID(dir), dir: dir})
		}
	}
	return roots
}

// isValidMemoryRoot rejects candidate roots where projects/, the project key
// directory, or memory/ itself is a symlink so an arbitrary symlink target is
// never authorized as a session memory root.
func isValidMemoryRoot(cfgDir, key string) bool {
	projectsDir := filepath.Join(cfgDir, "projects")
	projectDir := filepath.Join(projectsDir, key)
	memDir := filepath.Join(projectDir, "memory")
	for _, candidate := range []string{projectsDir, projectDir, memDir} {
		info, err := os.Lstat(candidate)
		if err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				continue
			}
			return false
		}
		if info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
			return false
		}
	}
	return true
}

func isMemoryNotFoundErr(err error) bool {
	var apiErr *apierr.Error
	if !errors.As(err, &apiErr) {
		return false
	}
	return apiErr.Code == "WORKSPACE_FILE_NOT_FOUND" || apiErr.Code == "SESSION_WORKSPACE_NOT_FOUND"
}

func (s *Service) resolveMemoryFileRoot(ctx context.Context, rec domain.SessionRecord, rel, rootID string) (string, error) {
	clean, err := cleanWorkspaceRelativePath(rel)
	if err != nil {
		return "", err
	}
	wantRoot := strings.TrimSpace(rootID)
	for _, root := range s.sessionMemoryRoots(ctx, rec) {
		if wantRoot != "" && root.id != wantRoot {
			continue
		}
		_, _, err := confinedWorkspaceFile(root.dir, clean)
		if err == nil {
			return root.dir, nil
		}
		if isMemoryNotFoundErr(err) {
			if wantRoot != "" {
				break
			}
			continue
		}
		return "", err
	}
	return "", apierr.NotFound("MEMORY_FILE_NOT_FOUND", "Memory file not found")
}

// GetMemoryFile reads one bounded file inside the session's or project's agent
// memory directory. Memory files are not git-tracked in the session worktree,
// so they are returned as unmodified files with no diff.
func (s *Service) GetMemoryFile(ctx context.Context, id domain.SessionID, rawPath, rootID string) (WorkspaceFileDetail, error) {
	rec, err := s.sessionWorkspaceRecord(ctx, id)
	if err != nil {
		return WorkspaceFileDetail{}, err
	}
	clean, err := cleanWorkspaceRelativePath(rawPath)
	if err != nil {
		return WorkspaceFileDetail{}, err
	}
	rootDir, err := s.resolveMemoryFileRoot(ctx, rec, clean, rootID)
	if err != nil {
		return WorkspaceFileDetail{}, err
	}
	detail, err := scratchWorkspaceFile(rootDir, id, clean)
	if err != nil {
		return WorkspaceFileDetail{}, err
	}
	detail.Status = WorkspaceFileUnmodified
	detail.Additions = 0
	detail.Deletions = 0
	return finalizeWorkspaceFileDetail(detail), nil
}

// UpdateMemoryFile replaces one existing, bounded UTF-8 file inside the
// session's or project's agent memory directory after verifying its fingerprint.
func (s *Service) UpdateMemoryFile(ctx context.Context, id domain.SessionID, input UpdateWorkspaceFileInput, rootID string) (WorkspaceFileDetail, error) {
	if input.ExpectedFileFingerprint == "" {
		return WorkspaceFileDetail{}, apierr.Invalid("WORKSPACE_FILE_FINGERPRINT_REQUIRED", "expectedFileFingerprint is required", nil)
	}
	if len(input.Content) > maxWorkspaceFileBytes {
		return WorkspaceFileDetail{}, apierr.Invalid("WORKSPACE_FILE_TOO_LARGE", "File is too large to edit", map[string]any{"limitBytes": maxWorkspaceFileBytes})
	}
	if !utf8.ValidString(input.Content) || isBinary([]byte(input.Content)) {
		return WorkspaceFileDetail{}, apierr.Invalid("WORKSPACE_FILE_BINARY", "Only UTF-8 text files can be edited", nil)
	}
	if err := ctx.Err(); err != nil {
		return WorkspaceFileDetail{}, err
	}

	s.workspaceEditsMu.Lock()
	defer s.workspaceEditsMu.Unlock()

	current, err := s.GetMemoryFile(ctx, id, input.Path, rootID)
	if err != nil {
		return WorkspaceFileDetail{}, err
	}
	if current.Binary || current.ContentTruncated {
		return WorkspaceFileDetail{}, apierr.Invalid("WORKSPACE_FILE_NOT_EDITABLE", "Only complete text files can be edited", nil)
	}
	if current.FileFingerprint != input.ExpectedFileFingerprint {
		return WorkspaceFileDetail{}, apierr.Conflict("WORKSPACE_FILE_STALE", "File changed while it was being edited", map[string]any{"fileFingerprint": current.FileFingerprint})
	}

	rec, err := s.sessionWorkspaceRecord(ctx, id)
	if err != nil {
		return WorkspaceFileDetail{}, err
	}
	clean, err := cleanWorkspaceRelativePath(input.Path)
	if err != nil {
		return WorkspaceFileDetail{}, err
	}
	rootDir, err := s.resolveMemoryFileRoot(ctx, rec, clean, rootID)
	if err != nil {
		return WorkspaceFileDetail{}, err
	}
	if err := atomicReplaceMemoryFileInRoot(rootDir, clean, current.Content, []byte(input.Content)); err != nil {
		return WorkspaceFileDetail{}, err
	}
	return s.GetMemoryFile(ctx, id, input.Path, rootID)
}

// atomicReplaceMemoryFileInRoot opens rootDir with os.Root so the OS enforces
// confinement for both the pre-commit read and the atomic temp-file rename,
// rejecting any symlink swap that escapes rootDir.
func atomicReplaceMemoryFileInRoot(rootDir, relPath, expected string, content []byte) error {
	root, err := os.OpenRoot(rootDir)
	if err != nil {
		return apierr.NotFound("MEMORY_FILE_NOT_FOUND", "Memory file not found")
	}
	defer func() { _ = root.Close() }()

	name := filepath.FromSlash(relPath)
	info, err := root.Lstat(name)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return apierr.NotFound("MEMORY_FILE_NOT_FOUND", "Memory file not found")
		}
		return apierr.Invalid("INVALID_WORKSPACE_PATH", "path escapes session memory directory", nil)
	}
	if !info.Mode().IsRegular() {
		return apierr.Invalid("INVALID_WORKSPACE_PATH", "Memory path must be a regular file", nil)
	}
	latest, err := root.ReadFile(name)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return apierr.NotFound("MEMORY_FILE_NOT_FOUND", "Memory file not found")
		}
		return errors.Errorf("read memory file: %w", err)
	}
	if string(latest) != expected {
		return apierr.Conflict("WORKSPACE_FILE_STALE", "File changed while it was being edited", nil)
	}

	tmpRel, err := writeMemoryTempInRoot(root, relPath, info.Mode().Perm(), content)
	if err != nil {
		return err
	}
	cleanup := true
	defer func() {
		if cleanup {
			_ = root.Remove(tmpRel)
		}
	}()

	// Re-check immediately before atomic rename to keep the race window minimal.
	latest, err = root.ReadFile(name)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return apierr.NotFound("MEMORY_FILE_NOT_FOUND", "Memory file not found")
		}
		return errors.Errorf("read memory file: %w", err)
	}
	if string(latest) != expected {
		return apierr.Conflict("WORKSPACE_FILE_STALE", "File changed while it was being edited", nil)
	}
	if err := root.Rename(tmpRel, name); err != nil {
		return errors.Errorf("replace memory file: %w", err)
	}
	cleanup = false
	return nil
}

func writeMemoryTempInRoot(root *os.Root, relPath string, mode os.FileMode, content []byte) (string, error) {
	dir := path.Dir(relPath)
	var suffix [8]byte
	if _, err := rand.Read(suffix[:]); err != nil {
		return "", errors.Errorf("generate memory temp name: %w", err)
	}
	tmpBase := ".ao-memory-" + hex.EncodeToString(suffix[:]) + ".tmp"
	tmpRel := tmpBase
	if dir != "." && dir != "" {
		tmpRel = filepath.FromSlash(dir + "/" + tmpBase)
	}
	f, err := root.OpenFile(tmpRel, os.O_CREATE|os.O_EXCL|os.O_WRONLY, mode)
	if err != nil {
		return "", errors.Errorf("create memory temp file: %w", err)
	}
	if err := f.Chmod(mode); err != nil {
		_ = f.Close()
		_ = root.Remove(tmpRel)
		return "", errors.Errorf("chmod memory temp file: %w", err)
	}
	if _, err := f.Write(content); err != nil {
		_ = f.Close()
		_ = root.Remove(tmpRel)
		return "", errors.Errorf("write memory temp file: %w", err)
	}
	if err := f.Close(); err != nil {
		_ = root.Remove(tmpRel)
		return "", errors.Errorf("close memory temp file: %w", err)
	}
	return tmpRel, nil
}

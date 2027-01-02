package apiproviders

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"sort"
	"strings"
	"time"
)

const workspaceAuditMarker = "\n\nRepository execution (repository unchanged):\n```json\n"

type workspaceAudit struct {
	Commit        string            `json:"commit"`
	Mode          string            `json:"mode"`
	Rounds        int               `json:"rounds"`
	Tools         []string          `json:"tools"`
	Proposals     map[string]string `json:"proposals"`
	ReviewReceipt string            `json:"reviewReceipt,omitempty"`
	BaseReceipt   string            `json:"baseReceipt,omitempty"`
	Workspace     string            `json:"workspace,omitempty"`
	Checks        map[string]string `json:"checks,omitempty"`
	Patch         string            `json:"patch,omitempty"`
	ReviewGate    string            `json:"reviewGate,omitempty"`
}

// Only the daemon can attach this digest to a completed repository receipt.
func auditDigest(response string) string {
	i := strings.LastIndex(response, workspaceAuditMarker)
	if i < 0 {
		return ""
	}
	return fmt.Sprintf("%x", sha256.Sum256([]byte(response[i:])))
}

func receiptAudit(r Receipt) (workspaceAudit, error) {
	var a workspaceAudit
	i := strings.LastIndex(r.Response, workspaceAuditMarker)
	if i < 0 || r.Status != "completed" || r.RepositoryAuditSHA256 == "" || r.RepositoryAuditSHA256 != auditDigest(r.Response) {
		return a, ErrInvalid
	}
	tail := r.Response[i+len(workspaceAuditMarker):]
	if !strings.HasSuffix(tail, "\n```") || json.Unmarshal([]byte(strings.TrimSuffix(tail, "\n```")), &a) != nil || a.Commit == "" {
		return a, ErrInvalid
	}
	g, err := parseRepoGrant(r.Text)
	if err != nil || g == nil || g.Mode != a.Mode || g.ReviewReceipt != a.ReviewReceipt || g.BaseReceipt != a.BaseReceipt || len(g.Checks) != len(a.Checks) {
		return a, ErrInvalid
	}
	for _, name := range g.Checks {
		if !slices.Contains([]string{"passed", "failed", "blocked"}, a.Checks[name]) {
			return a, ErrInvalid
		}
	}
	for name, value := range a.Proposals {
		if !slices.Contains(g.Files, name) || len(value) > repoFileBytes || strings.ContainsRune(value, 0) {
			return a, ErrInvalid
		}
	}
	return a, nil
}

// A source must have exactly the approved paths, and a published execution
// must still contain the recorded bytes. Never execute Git in a mutable artifact.
func (s *Store) verifyReviewSource(r Receipt, a workspaceAudit, snap *repoSnapshot) error {
	g, err := parseRepoGrant(r.Text)
	if err != nil || g == nil || len(g.Files) != len(snap.files) || a.Commit != snap.commit {
		return ErrInvalid
	}
	for _, name := range g.Files {
		if snap.files[name] == nil {
			return ErrInvalid
		}
	}
	if a.Mode != "execute" {
		return nil
	}
	expected := filepath.Join("api-worktrees", r.ProjectID, r.ID)
	if a.Workspace != expected {
		return ErrInvalid
	}
	anchor, err := os.OpenRoot(s.dir)
	if err != nil {
		return ErrInvalid
	}
	defer anchor.Close()
	for _, name := range []string{"api-worktrees", filepath.Dir(expected), expected} {
		info, e := anchor.Lstat(name)
		if e != nil || !info.IsDir() || info.Mode().Perm()&0077 != 0 {
			return ErrInvalid
		}
	}
	root, err := anchor.OpenRoot(expected)
	if err != nil {
		return ErrInvalid
	}
	defer root.Close()
	// Reject added files, symlinks, and changed approved content. The Git
	// directory is never interpreted here (review uses the recorded snapshot).
	seen := map[string]bool{}
	err = filepath.WalkDir(filepath.Join(s.dir, expected), func(p string, entry os.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		rel, e := filepath.Rel(filepath.Join(s.dir, expected), p)
		if e != nil {
			return e
		}
		if rel == "." {
			return nil
		}
		if rel == ".git" && entry.IsDir() {
			return filepath.SkipDir
		}
		if entry.Type()&os.ModeSymlink != 0 {
			return ErrInvalid
		}
		if entry.IsDir() {
			return nil
		}
		name := filepath.ToSlash(rel)
		f := snap.files[name]
		if f == nil || !entry.Type().IsRegular() {
			return ErrInvalid
		}
		want := f.original
		if content, ok := a.Proposals[name]; ok {
			want = content
		}
		file, e := root.Open(rel)
		if e != nil {
			return e
		}
		defer file.Close()
		data, e := io.ReadAll(io.LimitReader(file, repoFileBytes+1))
		if e != nil || string(data) != want {
			return ErrInvalid
		}
		seen[name] = true
		return nil
	})
	if err != nil || len(seen) != len(snap.files) {
		return ErrInvalid
	}
	return nil
}

// reviewVerdict accepts only an explicit standalone verdict on the first
// non-empty line, including common Markdown emphasis. Never infer approval
// from prose, quoted evidence, or a later occurrence of the marker.
func reviewVerdict(answer string) string {
	first, _, _ := strings.Cut(strings.TrimSpace(answer), "\n")
	first = strings.TrimSpace(first)
	for _, wrapper := range []string{"**", "__", "`"} {
		if strings.HasPrefix(first, wrapper) && strings.HasSuffix(first, wrapper) && len(first) > 2*len(wrapper) {
			first = strings.TrimSpace(first[len(wrapper) : len(first)-len(wrapper)])
			break
		}
	}
	switch first {
	case "AO_REVIEW: PASS":
		return "pass"
	case "AO_REVIEW: CHANGES":
		return "changes"
	default:
		return "unverified"
	}
}

func reviewGate(answer string, prior workspaceAudit) string {
	verdict := reviewVerdict(answer)
	if prior.Mode != "execute" || len(prior.Checks) == 0 {
		if verdict == "changes" {
			return "changes"
		}
		return "unverified"
	}
	// Local failure requires correction even if the reviewer formats its
	// response incorrectly. Approval still requires an affirmative verdict.
	blocked := false
	for _, v := range prior.Checks {
		if v == "failed" {
			return "changes"
		}
		if v != "passed" {
			blocked = true
		}
	}
	if verdict == "changes" {
		return "changes"
	}
	if blocked || verdict != "pass" {
		return "unverified"
	}
	return "approved"
}

func approvedChecks(checks []string) bool {
	if len(checks) > 2 {
		return false
	}
	seen := map[string]bool{}
	for _, c := range checks {
		if (c != "git-diff-check" && c != "python-unittest") || seen[c] {
			return false
		}
		seen[c] = true
	}
	return true
}

func (s *Store) makeWorkspace(ctx context.Context, project, id string, snap *repoSnapshot) error {
	parent := filepath.Join(s.dir, "api-worktrees", project)
	for _, p := range []string{filepath.Join(s.dir, "api-worktrees"), parent} {
		if err := os.Mkdir(p, 0700); err != nil && !os.IsExist(err) {
			return ErrUnavailable
		}
		info, err := os.Lstat(p)
		if err != nil || !info.IsDir() || info.Mode().Perm()&0077 != 0 {
			return ErrUnavailable
		}
	}
	dir, err := os.MkdirTemp(parent, ".staging-")
	if err != nil {
		return ErrUnavailable
	}
	snap.workspace = dir
	snap.published = filepath.Join(parent, id)
	if _, err = os.Lstat(snap.published); !os.IsNotExist(err) {
		return ErrConflict
	}
	if _, err = repoGit(ctx, dir, "init", "-q", "--template="); err != nil {
		return err
	}
	names := make([]string, 0, len(snap.files))
	folded := map[string]bool{}
	for name, f := range snap.files {
		if folded[strings.ToLower(name)] {
			return ErrInvalid
		}
		folded[strings.ToLower(name)] = true
		target := filepath.Join(dir, filepath.FromSlash(name))
		if err = os.MkdirAll(filepath.Dir(target), 0700); err != nil {
			return ErrUnavailable
		}
		if err = os.WriteFile(target, []byte(f.original), 0600); err != nil {
			return ErrUnavailable
		}
		names = append(names, name)
	}
	sort.Strings(names)
	if _, err = repoGit(ctx, dir, append([]string{"add", "--"}, names...)...); err != nil {
		return err
	}
	for name, f := range snap.files {
		if f.current != f.original {
			if err = snap.writeWorkspace(name, f.current); err != nil {
				return err
			}
		}
	}
	return nil
}

func (s *repoSnapshot) writeWorkspace(name, content string) error {
	if s.workspace == "" || s.mode != "execute" || !validRepoPath(name) || s.files[name] == nil {
		return ErrInvalid
	}
	// Only the daemon writes these regular files; executable checks receive a read-only mount.
	root, err := os.OpenRoot(s.workspace)
	if err != nil {
		return ErrUnavailable
	}
	defer root.Close()
	info, err := root.Lstat(filepath.FromSlash(name))
	if err != nil || !info.Mode().IsRegular() {
		return ErrUnavailable
	}
	if err := root.WriteFile(filepath.FromSlash(name), []byte(content), 0600); err != nil {
		return ErrUnavailable
	}
	return nil
}

func (s *repoSnapshot) publishWorkspace() (string, error) {
	if s.workspace == "" || s.published == "" {
		return "", ErrInvalid
	}
	if err := os.Rename(s.workspace, s.published); err != nil {
		return "", ErrUnavailable
	}
	s.workspace = ""
	return filepath.Join("api-worktrees", filepath.Base(filepath.Dir(s.published)), filepath.Base(s.published)), nil
}

func (s *repoSnapshot) runCheck(ctx context.Context, name string) string {
	if !contains(s.checks, name) || s.workspace == "" {
		return "denied"
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	switch name {
	case "git-diff-check":
		cmd := exec.CommandContext(ctx, "git", "-C", s.workspace, "diff", "--no-ext-diff", "--no-textconv", "--check", "--")
		cmd.Env = workspaceEnv()
		cmd.Stdout, cmd.Stderr = io.Discard, io.Discard
		err := cmd.Run()
		if err == nil {
			return "passed"
		}
		var exit *exec.ExitError
		if ctx.Err() == nil && errors.As(err, &exit) && exit.ExitCode() == 2 {
			return "failed"
		}
		return "blocked"
	case "python-unittest":
		return sandboxPython(ctx, s.workspace)
	}
	return "denied"
}

func workspaceEnv() []string {
	return []string{"PATH=" + os.Getenv("PATH"), "HOME=" + os.DevNull, "GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL=" + os.DevNull, "GIT_TERMINAL_PROMPT=0", "GIT_OPTIONAL_LOCKS=0", "GIT_LITERAL_PATHSPECS=1", "GIT_NO_REPLACE_OBJECTS=1", "GIT_NO_LAZY_FETCH=1"}
}

const pythonTest = "import sys,unittest,resource; resource.setrlimit(resource.RLIMIT_CPU,(10,10)); resource.setrlimit(resource.RLIMIT_NOFILE,(64,64)); sys.path.insert(0,'.'); r=unittest.TextTestRunner().run(unittest.defaultTestLoader.discover('.',pattern='test*.py')); sys.exit(43 if r.testsRun==0 else (0 if r.wasSuccessful() else 42))"

func sandboxPython(ctx context.Context, dir string) string {
	verdict, _ := sandboxPythonDiagnostic(ctx, dir)
	return verdict
}

func sandboxPythonDiagnostic(ctx context.Context, dir string) (string, string) {
	// No unsandboxed fallback; use an OS-owned Python and a bounded read-only fixture.
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "linux":
		if _, err := os.Stat("/usr/bin/bwrap"); err != nil {
			return "blocked", "sandbox prerequisite unavailable"
		}
		if _, err := os.Stat("/usr/bin/python3"); err != nil {
			return "blocked", "sandbox prerequisite unavailable"
		}
		args := []string{"--unshare-all", "--die-with-parent", "--new-session", "--ro-bind", "/usr", "/usr"}
		for _, p := range []string{"/lib", "/lib64", "/bin", "/sbin"} {
			if _, err := os.Stat(p); err == nil {
				args = append(args, "--ro-bind", p, p)
			}
		}
		args = append(args, "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--ro-bind", dir, "/work", "--chdir", "/work", "--clearenv", "--setenv", "HOME", "/tmp", "--setenv", "PATH", "/usr/bin", "/usr/bin/python3", "-I", "-B", "-S", "-c", pythonTest)
		cmd = exec.CommandContext(ctx, "/usr/bin/bwrap", args...)
	case "darwin":
		if _, err := os.Stat("/usr/bin/sandbox-exec"); err != nil {
			return "blocked", "sandbox prerequisite unavailable"
		}
		paths := []string{"/System", "/usr/bin", "/usr/lib", "/usr/share", "/Library/Developer/CommandLineTools", "/Library/Frameworks/Python.framework", "/opt/homebrew/Cellar", "/opt/homebrew/opt", "/opt/homebrew/lib", "/usr/local/Cellar", "/usr/local/opt", "/usr/local/lib"}
		realDir, err := filepath.EvalSymlinks(dir)
		if err != nil {
			return "blocked", "sandbox prerequisite unavailable"
		}
		profile := macPythonSandboxProfile(paths, realDir)
		// Probe only trusted interpreter startup; never replay repository tests on another interpreter.
		var diagnostics []string
		for _, candidate := range []struct{ path, label string }{
			{"/opt/homebrew/bin/python3", "Homebrew-arm64"},
			{"/usr/local/bin/python3", "Homebrew-or-framework"},
			{"/usr/bin/python3", "Apple"},
		} {
			resolved, err := filepath.EvalSymlinks(candidate.path)
			if err != nil {
				diagnostics = append(diagnostics, candidate.label+": unavailable")
				continue
			}
			trusted := false
			for _, p := range paths {
				if strings.HasPrefix(resolved, p+"/") {
					trusted = true
					break
				}
			}
			if !trusted {
				diagnostics = append(diagnostics, candidate.label+": outside trusted runtime paths")
				continue
			}
			probeCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
			probe := exec.CommandContext(probeCtx, "/usr/bin/sandbox-exec", "-p", profile, resolved, "-I", "-B", "-S", "-c", "import unittest,resource")
			probe.Dir = realDir
			probe.Env = sandboxPythonEnv()
			output, err := probe.CombinedOutput()
			timeout := probeCtx.Err() != nil
			cancel()
			if err != nil {
				diagnostics = append(diagnostics, candidate.label+": "+macPythonProbeReason(string(output), timeout, err))
				continue
			}
			cmd = exec.CommandContext(ctx, "/usr/bin/sandbox-exec", "-p", profile, resolved, "-I", "-B", "-S", "-c", pythonTest)
			cmd.Dir = realDir
			break
		}
		if cmd == nil {
			return "blocked", strings.Join(diagnostics, "; ")
		}
	default:
		return "blocked", "sandbox prerequisite unavailable"
	}
	cmd.Env = sandboxPythonEnv()
	cmd.Stdout, cmd.Stderr = io.Discard, io.Discard
	err := cmd.Run()
	if err == nil {
		return "passed", ""
	}
	var exit *exec.ExitError
	if ctx.Err() == nil && errors.As(err, &exit) && exit.ExitCode() == 42 {
		return "failed", "Python tests failed"
	}
	return "blocked", "sandboxed execution unavailable or no tests discovered"
}

func sandboxPythonEnv() []string {
	return []string{"PATH=/usr/bin:/bin", "HOME=/nonexistent", "LC_ALL=C", "PYTHONDONTWRITEBYTECODE=1"}
}

func macPythonSandboxProfile(paths []string, workspace string) string {
	profile := "(version 1) (deny default) (allow process-exec) (allow sysctl-read) (allow file-read-metadata) (allow file-read-data"
	for _, p := range paths {
		profile += fmt.Sprintf(" (subpath %q)", p)
	}
	profile += fmt.Sprintf(" (subpath %q)", workspace)
	// dyld resolves the root directory and system cache before main. A literal
	// root read permits directory entries only, never descendants. Apple dyld
	// also recognizes this alternate OS Cryptex path. No general Preboot access.
	profile += " (literal \"/\") (literal \"/dev/null\") (literal \"/dev/urandom\") (subpath \"/private/preboot/Cryptexes/OS\"))"
	// dyld and Python extensions need executable mapping of trusted runtime libraries, not repository code.
	profile += " (allow file-map-executable"
	for _, p := range paths {
		if p != "/usr/share" {
			profile += fmt.Sprintf(" (subpath %q)", p)
		}
	}
	return profile + " (subpath \"/private/preboot/Cryptexes/OS\"))"
}

func macPythonProbeReason(output string, timeout bool, err error) string {
	if timeout {
		return "startup timed out"
	}
	msg := strings.ToLower(output)
	switch {
	case strings.Contains(msg, "sandbox_apply") && strings.Contains(msg, "operation not permitted"):
		return "OS refused sandbox application"
	case strings.Contains(msg, "dyld") || strings.Contains(msg, "library not loaded") || strings.Contains(msg, "mapped file"):
		return "runtime library loading denied or unavailable"
	case strings.Contains(msg, "modulenotfounderror") || strings.Contains(msg, "fatal python error") || strings.Contains(msg, "importerror"):
		return "Python standard library initialization failed"
	case strings.Contains(msg, "operation not permitted") || strings.Contains(msg, "permission denied"):
		return "sandbox denied interpreter startup"
	case strings.Contains(msg, "sandbox-exec:"):
		return "sandbox helper rejected startup"
	}
	var exit *exec.ExitError
	if errors.As(err, &exit) {
		if exit.ExitCode() == -1 && exit.ProcessState != nil {
			return "startup terminated: " + exit.ProcessState.String()
		}
		return fmt.Sprintf("startup exit code %d", exit.ExitCode())
	}
	return "could not launch interpreter"
}

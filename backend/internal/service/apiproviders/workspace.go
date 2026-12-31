package apiproviders

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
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
	ReviewGate    string            `json:"reviewGate,omitempty"`
}

func receiptAudit(r Receipt) (workspaceAudit, error) {
	var a workspaceAudit
	i := strings.LastIndex(r.Response, workspaceAuditMarker)
	if i < 0 {
		return a, ErrInvalid
	}
	tail := r.Response[i+len(workspaceAuditMarker):]
	if !strings.HasSuffix(tail, "\n```") || json.Unmarshal([]byte(strings.TrimSuffix(tail, "\n```")), &a) != nil || a.Commit == "" {
		return a, ErrInvalid
	}
	return a, nil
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
	if err := os.MkdirAll(parent, 0700); err != nil {
		return ErrUnavailable
	}
	for _, p := range []string{filepath.Join(s.dir, "api-worktrees"), parent} {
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
	if err := os.WriteFile(filepath.Join(s.workspace, filepath.FromSlash(name)), []byte(content), 0600); err != nil {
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
	// No unsandboxed fallback; use an OS-owned Python and a bounded read-only fixture.
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "linux":
		if _, err := os.Stat("/usr/bin/bwrap"); err != nil {
			return "blocked"
		}
		if _, err := os.Stat("/usr/bin/python3"); err != nil {
			return "blocked"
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
			return "blocked"
		}
		python := ""
		for _, candidate := range []string{"/opt/homebrew/bin/python3", "/usr/local/bin/python3", "/usr/bin/python3"} {
			if _, err := os.Stat(candidate); err == nil {
				python = candidate
				break
			}
		}
		if python == "" {
			return "blocked"
		}
		resolved, err := filepath.EvalSymlinks(python)
		if err != nil {
			return "blocked"
		}
		paths := []string{"/System", "/usr/bin", "/usr/lib", "/usr/share", "/Library/Developer/CommandLineTools", "/Library/Frameworks/Python.framework", "/opt/homebrew/Cellar", "/opt/homebrew/opt", "/opt/homebrew/lib", "/usr/local/Cellar", "/usr/local/opt", "/usr/local/lib"}
		trusted := false
		for _, p := range paths {
			if strings.HasPrefix(resolved, p+"/") {
				trusted = true
			}
		}
		if !trusted {
			return "blocked"
		}
		realDir, err := filepath.EvalSymlinks(dir)
		if err != nil {
			return "blocked"
		}
		profile := "(version 1) (deny default) (allow process-exec) (allow sysctl-read) (allow file-read-metadata) (allow file-read-data"
		for _, p := range append(paths, realDir) {
			profile += fmt.Sprintf(" (subpath %q)", p)
		}
		profile += " (literal \"/dev/null\") (literal \"/dev/urandom\"))"
		cmd = exec.CommandContext(ctx, "/usr/bin/sandbox-exec", "-p", profile, python, "-I", "-B", "-S", "-c", pythonTest)
		cmd.Dir = dir
	default:
		return "blocked"
	}
	cmd.Env = []string{"PATH=/usr/bin:/bin", "HOME=/nonexistent", "LC_ALL=C", "PYTHONDONTWRITEBYTECODE=1"}
	cmd.Stdout, cmd.Stderr = io.Discard, io.Discard
	err := cmd.Run()
	if err == nil {
		return "passed"
	}
	var exit *exec.ExitError
	if ctx.Err() == nil && errors.As(err, &exit) && exit.ExitCode() == 42 {
		return "failed"
	}
	return "blocked"
}

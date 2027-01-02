package apiproviders

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func TestRepositoryWorkspaceWritesAndChecks(t *testing.T) {
	root := repoFixture(t)
	calls := 0
	s := repoStore(t, func(r *http.Request) (*http.Response, error) {
		calls++
		switch calls {
		case 1:
			return toolReply("write", "write_file", `{"path":"README.md","content":"changed  \n"}`, ""), nil
		case 2:
			return toolReply("check", "run_check", `{"name":"git-diff-check"}`, ""), nil
		case 3:
			var body map[string]any
			json.NewDecoder(r.Body).Decode(&body)
			b, _ := json.Marshal(body)
			if !strings.Contains(string(b), "git-diff-check: failed") {
				t.Fatal("no real failing check", string(b))
			}
			return finalReply(), nil
		}
		t.Fatal("too many calls")
		return nil, ErrProvider
	})
	req := repoReq("workspace", "dev", "execute")
	req.Text = strings.Replace(req.Text, `"files"`, `"checks":["git-diff-check"],"files"`, 1)
	r, e := s.RunWithRepository(context.Background(), "project", Identity{ID: "dev"}, req, root)
	if e != nil || r.Status != "completed" {
		t.Fatal(r, e)
	}
	a, e := receiptAudit(r)
	if e != nil || a.Workspace == "" || a.Checks["git-diff-check"] != "failed" {
		t.Fatal(a, e)
	}
	b, e := os.ReadFile(filepath.Join(s.dir, a.Workspace, "README.md"))
	if e != nil || string(b) != "changed  \n" {
		t.Fatal(string(b), e)
	}
	b, e = os.ReadFile(filepath.Join(root, "README.md"))
	if e != nil || string(b) != "fixture-value\n" {
		t.Fatal("original modified")
	}
	old, e := New(s.dir).RunWithRepository(context.Background(), "project", Identity{ID: "dev"}, req, "")
	if e != nil || old != r || calls != 3 {
		t.Fatal("retry duplicated paid work", e)
	}
}

func TestRepositoryWorkflowCorrectionAndIndependentAPIReview(t *testing.T) {
	root := repoFixture(t)
	calls := 0
	s := repoStore(t, func(r *http.Request) (*http.Response, error) {
		calls++
		switch calls {
		case 1:
			return toolReply("write", "write_file", `{"path":"README.md","content":"wrong  \n"}`, ""), nil
		case 2:
			return finalReply(), nil
		case 3, 6:
			if r.URL.Host != "review.example.invalid" {
				t.Fatal("review routed to wrong provider")
			}
			var b map[string]any
			json.NewDecoder(r.Body).Decode(&b)
			raw, _ := json.Marshal(b)
			if b["tools"] != nil || !strings.Contains(string(raw), "explicitly shared same-project receipt") {
				t.Fatal("review gained tools or lacked context")
			}
			verdict := "AO_REVIEW: CHANGES"
			if calls == 6 {
				verdict = "AO_REVIEW: PASS"
				if !strings.Contains(string(raw), "corrected") {
					t.Fatal("correction absent")
				}
			}
			return mockResponse(`{"choices":[{"message":{"content":"` + verdict + `"}}],"usage":{"prompt_tokens":12,"completion_tokens":5}}`), nil
		case 4:
			return toolReply("fix", "write_file", `{"path":"README.md","content":"corrected\n"}`, ""), nil
		case 5:
			return finalReply(), nil
		}
		t.Fatal("unexpected provider round")
		return nil, ErrProvider
	})
	// Use a distinct explicitly selected OpenAI-compatible reviewer account.
	if _, e := s.Save(context.Background(), SaveRequest{Provider: Provider{ID: "review", Name: "Reviewer", BaseURL: "https://review.example.invalid", Protocol: OpenAIChat, Enabled: true}, APIKey: "review-key"}); e != nil {
		t.Fatal(e)
	}
	req := repoReq("workflow", "dev", "execute")
	req.Text = strings.Replace(req.Text, `"files"`, `"checks":["git-diff-check"],"reviewerId":"qa","reviewerProvider":"review","files"`, 1)
	dev, qa := Identity{ID: "dev"}, Identity{ID: "qa"}
	result, e := s.RunRepositoryWorkflow(context.Background(), "project", dev, qa, req, root)
	if e != nil || result.Status != "completed" || !strings.HasPrefix(result.Response, "AO_REVIEW: PASS") || calls != 6 {
		t.Fatal(result, e, calls)
	}
	history, e := s.History("project")
	if e != nil || len(history.Receipts) != 4 {
		t.Fatal(history, e)
	}
	first, _ := receiptAudit(history.Receipts[0])
	correction, _ := receiptAudit(history.Receipts[2])
	reviewAudit, _ := receiptAudit(history.Receipts[1])
	finalAudit, _ := receiptAudit(history.Receipts[3])
	if reviewAudit.ReviewGate != "changes" || finalAudit.ReviewGate != "approved" {
		t.Fatal(reviewAudit, finalAudit)
	}
	if first.Checks["git-diff-check"] != "failed" || correction.Checks["git-diff-check"] != "passed" || correction.BaseReceipt != history.Receipts[0].ID {
		t.Fatal(first, correction)
	}
	b, _ := os.ReadFile(filepath.Join(s.dir, correction.Workspace, "README.md"))
	if string(b) != "corrected\n" {
		t.Fatal(string(b))
	}
	again, e := s.RunRepositoryWorkflow(context.Background(), "project", dev, qa, req, root)
	if e != nil || again != result || calls != 6 {
		t.Fatal("workflow retry duplicated turns", e, calls)
	}
	if _, e = s.RunRepositoryWorkflow(context.Background(), "other", dev, dev, req, root); e == nil || calls != 6 {
		t.Fatal("self review permitted")
	}
}

func TestRepositoryWorkspaceDeniedCheckAndUncertainCleanup(t *testing.T) {
	root := repoFixture(t)
	calls := 0
	s := repoStore(t, func(r *http.Request) (*http.Response, error) {
		calls++
		if calls == 1 {
			return toolReply("bad", "run_check", `{"name":"shell","command":"echo unsafe"}`, ""), nil
		}
		if calls == 2 {
			return toolReply("write", "write_file", `{"path":"README.md","content":"uncertain\n"}`, ""), nil
		}
		return nil, ErrProvider
	})
	req := repoReq("uncertain", "dev", "execute")
	r, e := s.RunWithRepository(context.Background(), "project", Identity{ID: "dev"}, req, root)
	if e != nil || r.Status != "uncertain" {
		t.Fatal(r, e)
	}
	entries, e := os.ReadDir(filepath.Join(s.dir, "api-worktrees", "project"))
	if e != nil || len(entries) != 0 {
		t.Fatal("uncertain workspace retained", entries, e)
	}
}

func TestMacPythonSandboxRuntimeMapping(t *testing.T) {
	profile := macPythonSandboxProfile([]string{"/System", "/usr/lib", "/usr/share", "/opt/homebrew/Cellar"}, "/private/fixture")
	mapping := strings.Split(profile, "(allow file-map-executable")
	if len(mapping) != 2 || !strings.Contains(mapping[1], `(subpath "/System")`) || !strings.Contains(mapping[1], `(subpath "/opt/homebrew/Cellar")`) {
		t.Fatal("trusted runtime mapping missing")
	}
	if !strings.Contains(mapping[0], `(literal "/")`) ||
		!strings.Contains(mapping[0], `(subpath "/private/preboot/Cryptexes/OS")`) ||
		!strings.Contains(mapping[1], `(subpath "/private/preboot/Cryptexes/OS")`) ||
		strings.Contains(profile, `(subpath "/")`) ||
		strings.Contains(profile, `(subpath "/private/preboot")`) ||
		strings.Contains(mapping[1], `(literal "/")`) {
		t.Fatal("dyld runtime rules missing or broadened")
	}
	if strings.Contains(mapping[1], "/private/fixture") || strings.Contains(mapping[1], "/usr/share") ||
		!strings.Contains(profile, "(deny default)") || strings.Contains(profile, "(allow file-write") ||
		strings.Contains(profile, "(allow network") {
		t.Fatal("repository or network access broadened")
	}
	for _, tc := range []struct{ output, want string }{
		{"sandbox-exec: sandbox_apply: Operation not permitted", "OS refused sandbox application"},
		{"dyld: Library not loaded: /private/sensitive/path", "runtime library loading denied or unavailable"},
		{"ModuleNotFoundError: No module named unittest", "Python standard library initialization failed"},
		{"sandbox-exec: execvp() failed: Operation not permitted", "sandbox denied interpreter startup"},
	} {
		if got := macPythonProbeReason(tc.output, false, nil); got != tc.want {
			t.Fatal(got)
		}
	}
}

func TestRepositorySandboxPython(t *testing.T) {
	dir := t.TempDir()
	if e := os.WriteFile(filepath.Join(dir, "test_fixture.py"), []byte("import unittest\nclass Case(unittest.TestCase):\n def test_value(self): self.assertEqual(1,1)\n"), 0600); e != nil {
		t.Fatal(e)
	}
	verdict, reason := sandboxPythonDiagnostic(context.Background(), dir)
	if verdict == "blocked" {
		t.Skipf("OS sandbox unavailable (no unsandboxed fallback): %s", reason)
	}
	if verdict != "passed" {
		t.Fatal(verdict)
	}
	if e := os.WriteFile(filepath.Join(dir, "test_fixture.py"), []byte("import unittest\nclass Case(unittest.TestCase):\n def test_value(self): self.assertEqual(1,2)\n"), 0600); e != nil {
		t.Fatal(e)
	}
	if verdict = sandboxPython(context.Background(), dir); verdict != "failed" {
		t.Fatal(verdict)
	}
	outside := filepath.Join(t.TempDir(), "private.txt")
	if err := os.WriteFile(outside, []byte("private sentinel"), 0600); err != nil {
		t.Fatal(err)
	}
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	port := strconv.Itoa(listener.Addr().(*net.TCPAddr).Port)
	fixture := "import unittest,os,socket\nclass Case(unittest.TestCase):\n def test_boundaries(self):\n  with self.assertRaises(OSError): open('unexpected-write', 'w').close()\n  with self.assertRaises(OSError): open(" + strconv.Quote(outside) + ").close()\n  with self.assertRaises(OSError): socket.create_connection(('127.0.0.1'," + port + "), timeout=1).close()\n"
	if err := os.WriteFile(filepath.Join(dir, "test_fixture.py"), []byte(fixture), 0600); err != nil {
		t.Fatal(err)
	}
	if verdict = sandboxPython(context.Background(), dir); verdict != "passed" {
		t.Fatalf("sandbox containment check: %s", verdict)
	}
	if _, err := os.Stat(filepath.Join(dir, "unexpected-write")); !os.IsNotExist(err) {
		t.Fatal("sandbox wrote to the repository")
	}
}

func TestRepositoryReviewGateCannotOverrideChecks(t *testing.T) {
	for _, tc := range []struct{ verdict, check, want string }{
		{"AO_REVIEW: PASS", "failed", "changes"},
		{"AO_REVIEW: PASS", "blocked", "unverified"},
		{"AO_REVIEW: PASS", "passed", "approved"},
		{"AO_REVIEW: CHANGES", "passed", "changes"},
		{"Unclear", "passed", "unverified"},
		{"Unclear", "failed", "changes"},
		{"\n**AO_REVIEW: PASS**\nVerified", "passed", "approved"},
		{"__AO_REVIEW: CHANGES__", "passed", "changes"},
		{"`AO_REVIEW: PASS`", "passed", "approved"},
		{"AO_REVIEW: PASS? not verified", "passed", "unverified"},
		{"Evidence says\nAO_REVIEW: PASS", "passed", "unverified"},
		{"> AO_REVIEW: PASS", "passed", "unverified"},
		{"AO_REVIEW: PASS", "missing", "unverified"},
	} {
		if got := reviewGate(tc.verdict, workspaceAudit{Mode: "execute", Checks: map[string]string{"git-diff-check": tc.check}}); got != tc.want {
			t.Fatal(tc, got)
		}
	}
}

// DeepSeek uses repository tools during review, unlike a text-only reviewer
// on another provider. Verify the exact reviewed file version and fail-closed
// gate, including real check failure with a nonconforming reviewer response.
func TestRepositoryWorkflowDeepSeekReviewSnapshot(t *testing.T) {
	root := repoFixture(t)
	calls := 0
	s := repoStore(t, func(r *http.Request) (*http.Response, error) {
		calls++
		var body struct {
			Messages []repoMessage    `json:"messages"`
			Tools    []map[string]any `json:"tools"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		checkRead := func(want string) {
			t.Helper()
			last := body.Messages[len(body.Messages)-1]
			if last.Role != "tool" || last.Content == nil || *last.Content != want {
				t.Fatalf("wrong read snapshot at call %d: %+v", calls, last)
			}
		}
		switch calls {
		case 1:
			return toolReply("write", "write_file", `{"path":"README.md","content":"fixture-value\nVERIFIED  \n"}`, ""), nil
		case 2:
			return finalReply(), nil
		case 3, 8:
			if len(body.Tools) != 1 {
				t.Fatal("reviewer should only have read tool")
			}
			if !strings.Contains(*body.Messages[0].Content, "Recorded local check verdicts:") {
				t.Fatal("missing authoritative check verdicts")
			}
			return toolReply("review-read", "read_file", `{"path":"README.md"}`, ""), nil
		case 4:
			checkRead("fixture-value\nVERIFIED  \n")
			// Real failure determines the gate even without an exact marker.
			return finalReply(), nil
		case 5:
			return toolReply("correction-read", "read_file", `{"path":"README.md"}`, ""), nil
		case 6:
			checkRead("fixture-value\nVERIFIED  \n")
			return toolReply("fix", "write_file", `{"path":"README.md","content":"fixture-value\nVERIFIED\n"}`, ""), nil
		case 7:
			return finalReply(), nil
		case 9:
			checkRead("fixture-value\nVERIFIED\n")
			return mockResponse(`{"choices":[{"finish_reason":"stop","message":{"content":"\n**AO_REVIEW: PASS**\nThe submitted correction is clean."}}],"usage":{"prompt_tokens":12,"completion_tokens":5}}`), nil
		}
		t.Fatalf("unexpected completion %d", calls)
		return nil, ErrProvider
	})
	req := repoReq("deepseek-workflow", "dev", "execute")
	req.Text = strings.Replace(req.Text, `"files"`, `"checks":["git-diff-check"],"reviewerId":"qa","reviewerModel":"deepseek-flash","reviewerEffort":"none","files"`, 1)
	dev, qa := Identity{ID: "dev"}, Identity{ID: "qa"}
	got, err := s.RunRepositoryWorkflow(context.Background(), "project", dev, qa, req, root)
	if err != nil || got.Status != "completed" || calls != 9 {
		t.Fatal(got, err, calls)
	}
	h, err := New(s.dir).History("project")
	if err != nil || len(h.Receipts) != 4 {
		t.Fatal(h, err)
	}
	var a [4]workspaceAudit
	for i, r := range h.Receipts {
		a[i], err = receiptAudit(r)
		if err != nil {
			t.Fatal(err)
		}
	}
	if a[0].Checks["git-diff-check"] != "failed" || a[1].ReviewGate != "changes" || a[1].ReviewReceipt != h.Receipts[0].ID || a[2].BaseReceipt != h.Receipts[0].ID || a[2].Checks["git-diff-check"] != "passed" || a[3].ReviewGate != "approved" || a[3].ReviewReceipt != h.Receipts[2].ID || len(a[1].Proposals) != 0 || len(a[3].Proposals) != 0 {
		t.Fatal(a)
	}
	replay, err := s.RunRepositoryWorkflow(context.Background(), "project", dev, qa, req, root)
	if err != nil || replay != got || calls != 9 {
		t.Fatal("duplicate paid execution", err, calls)
	}
}

func TestRepositoryAuditAuthorityAndWorkspaceTampering(t *testing.T) {
	ctx := context.Background()
	root := repoFixture(t)
	calls := 0
	s := repoStore(t, func(r *http.Request) (*http.Response, error) {
		calls++
		switch calls {
		case 1:
			return toolReply("write", "write_file", `{"path":"README.md","content":"changed\n"}`, ""), nil
		case 2:
			return finalReply(), nil
		default:
			t.Fatal("unexpected provider request after local rejection")
			return nil, ErrProvider
		}
	})
	req := repoReq("source", "dev", "execute")
	req.Text = strings.Replace(req.Text, `"files"`, `"checks":["git-diff-check"],"files"`, 1)
	r, err := s.RunWithRepository(ctx, "project", Identity{ID: "dev"}, req, root)
	if err != nil {
		t.Fatal(err)
	}
	a, err := receiptAudit(r)
	if err != nil || !strings.Contains(a.Patch, "+changed") || !strings.Contains(a.Patch, "-fixture-value") {
		t.Fatal(a, err)
	}
	forged := r
	forged.RepositoryAuditSHA256 = ""
	if _, err = receiptAudit(forged); err == nil {
		t.Fatal("accepted provider-authored audit")
	}
	forged = r
	forged.Response = strings.Replace(r.Response, "+changed", "+forged", 1)
	if _, err = receiptAudit(forged); err == nil {
		t.Fatal("accepted altered audit")
	}
	forged = r
	forged.Text = repoReq("source", "dev", "read").Text
	if _, err = receiptAudit(forged); err == nil {
		t.Fatal("accepted mismatched grant")
	}
	review := repoReq("review", "qa", "read")
	review.Text = strings.Replace(review.Text, `"files"`, `"reviewReceipt":"source","files"`, 1)
	artifact := filepath.Join(s.dir, a.Workspace)
	if err = os.WriteFile(filepath.Join(artifact, "README.md"), []byte("tampered\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = s.RunWithRepository(ctx, "project", Identity{ID: "qa"}, review, root); err == nil {
		t.Fatal("reviewed modified workspace")
	}
	if err = os.WriteFile(filepath.Join(artifact, "README.md"), []byte("changed\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(artifact, "extra.txt"), []byte("unexpected"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = s.RunWithRepository(ctx, "project", Identity{ID: "qa"}, review, root); err == nil {
		t.Fatal("reviewed unexpected workspace content")
	}
	if calls != 2 {
		t.Fatal(calls)
	}
}

package apiproviders

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func repoFixture(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	git := func(args ...string) {
		t.Helper()
		c := exec.Command("git", append([]string{"-C", root}, args...)...)
		if b, e := c.CombinedOutput(); e != nil {
			t.Fatalf("git fixture: %v %s", e, b)
		}
	}
	git("init", "-q", "--template=")
	if e := os.WriteFile(filepath.Join(root, "README.md"), []byte("fixture-value\n"), 0600); e != nil {
		t.Fatal(e)
	}
	if e := os.Symlink("README.md", filepath.Join(root, "link")); e != nil {
		t.Fatal(e)
	}
	git("add", "README.md", "link")
	git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "fixture")
	return root
}
func repoReq(id, member, mode string) Request {
	return Request{ID: id, MemberID: member, ProviderID: "ds", Model: "deepseek-flash", Effort: "none", Text: "/repo {\"mode\":\"" + mode + "\",\"files\":[\"README.md\"]}\nInspect the approved file.", AllowMetered: true}
}
func repoStore(t *testing.T, fn transportFunc) *Store {
	t.Helper()
	s := New(t.TempDir())
	s.client.Transport = transportFunc(func(r *http.Request) (*http.Response, error) {
		if r.Method == "GET" {
			return mockResponse(`{"data":[{"id":"deepseek-flash"},{"id":"deepseek-v4-pro"}]}`), nil
		}
		return fn(r)
	})
	if _, e := s.Save(context.Background(), SaveRequest{Provider: Provider{ID: "ds", Name: "DeepSeek", BaseURL: DeepSeekURL, Protocol: OpenAIChat, Enabled: true}, APIKey: "private-api-key"}); e != nil {
		t.Fatal(e)
	}
	return s
}
func toolReply(id, name, args, reason string) *http.Response {
	b, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"finish_reason": "tool_calls", "message": map[string]any{"role": "assistant", "content": nil, "reasoning_content": reason, "tool_calls": []any{map[string]any{"id": id, "type": "function", "function": map[string]any{"name": name, "arguments": args}}}}}}, "usage": map[string]int{"prompt_tokens": 10, "completion_tokens": 5}})
	return mockResponse(string(b))
}
func finalReply() *http.Response {
	return mockResponse(`{"choices":[{"finish_reason":"stop","message":{"content":"review complete"}}],"usage":{"prompt_tokens":20,"completion_tokens":7}}`)
}
func TestRepositoryExecutionProposalAndReview(t *testing.T) {
	root := repoFixture(t)
	ctx := context.Background()
	calls := 0
	s := repoStore(t, func(r *http.Request) (*http.Response, error) {
		calls++
		var b map[string]any
		if e := json.NewDecoder(r.Body).Decode(&b); e != nil {
			t.Fatal(e)
		}
		raw, _ := json.Marshal(b)
		switch calls {
		case 1:
			if strings.Contains(string(raw), "fixture-value") || len(b["tools"].([]any)) != 2 || b["max_tokens"] != nil {
				t.Fatal("unexpected disclosure or cap")
			}
			return toolReply("read", "read_file", `{"path":"README.md"}`, "reasoning sentinel"), nil
		case 2:
			if !strings.Contains(string(raw), "fixture-value") || !strings.Contains(string(raw), "reasoning sentinel") || !strings.Contains(string(raw), `"tool_call_id":"read"`) {
				t.Fatal("missing replay")
			}
			return toolReply("write", "propose_file", `{"path":"README.md","content":"proposed-value\n"}`, "another thought"), nil
		case 3:
			return finalReply(), nil
		case 4:
			if !strings.Contains(string(raw), "proposed-value") || len(b["tools"].([]any)) != 1 {
				t.Fatal("explicit review context missing or write tool exposed")
			}
			return toolReply("denied", "propose_file", `{"path":"README.md","content":"bad"}`, ""), nil
		case 5:
			if !strings.Contains(string(raw), "Denied: tool") {
				t.Fatal("denial absent")
			}
			return finalReply(), nil
		default:
			t.Fatal("unexpected request")
			return nil, ErrProvider
		}
	})
	id := Identity{ID: "dev", Name: "Developer"}
	req := repoReq("proposal", "dev", "edit")
	req.Effort = "high"
	a, e := s.RunWithRepository(ctx, "project", id, req, root)
	if e != nil || a.Status != "completed" || a.InputTokens != 40 || a.OutputTokens != 17 || !strings.Contains(a.Response, "proposed-value") || strings.Contains(a.Response, "reasoning sentinel") {
		t.Fatal(a, e)
	}
	original, _ := os.ReadFile(filepath.Join(root, "README.md"))
	if string(original) != "fixture-value\n" {
		t.Fatal("repository modified")
	}
	again, e := New(s.dir).RunWithRepository(ctx, "project", id, req, "")
	if e != nil || again != a || calls != 3 {
		t.Fatal("idempotency failed", e)
	}
	reviewer := Identity{ID: "qa", Name: "Reviewer"}
	review := repoReq("review", "qa", "read")
	review.Text = strings.Replace(review.Text, `"files"`, `"reviewReceipt":"proposal","files"`, 1)
	if _, e = s.RunWithRepository(ctx, "other", reviewer, review, root); !errors.Is(e, ErrInvalid) {
		t.Fatal("cross-project review permitted", e)
	}
	b, e := s.RunWithRepository(ctx, "project", reviewer, review, root)
	if e != nil || b.Status != "completed" || !strings.Contains(b.Response, `"reviewReceipt":"proposal"`) || !strings.Contains(b.Response, `"tools":["denied"]`) || strings.Contains(b.Response, `"README.md":"bad"`) {
		t.Fatal(b, e)
	}
	history, e := New(s.dir).History("project")
	if e != nil || len(history.Receipts) != 2 || history.Receipts[0] != a || history.Receipts[1] != b {
		t.Fatal("restart history", e)
	}
	other, _ := s.History("other")
	if len(other.Receipts) != 0 {
		t.Fatal("project leak")
	}
}
func TestRepositoryDeniesInvalidGrantsAndUnapprovedFiles(t *testing.T) {
	root := repoFixture(t)
	ctx := context.Background()
	calls := 0
	s := repoStore(t, func(r *http.Request) (*http.Response, error) {
		calls++
		if calls == 1 {
			return toolReply("x", "read_file", `{"path":"../secret"}`, ""), nil
		}
		var b map[string]any
		json.NewDecoder(r.Body).Decode(&b)
		raw, _ := json.Marshal(b)
		if !strings.Contains(string(raw), "Denied: path not approved") {
			t.Fatal("missing denial")
		}
		return finalReply(), nil
	})
	id := Identity{ID: "dev"}
	req := repoReq("test", "dev", "read")
	for _, f := range []string{"../README.md", "/etc/passwd", ".env", "link", "untracked.md", "README.md/other"} {
		bad := req
		bad.Text = strings.Replace(bad.Text, "README.md", f, 1)
		if _, e := s.RunWithRepository(ctx, "project", id, bad, root); !errors.Is(e, ErrInvalid) {
			t.Fatal(f, e)
		}
	}
	bad := req
	bad.AllowMetered = false
	if _, e := s.RunWithRepository(ctx, "project", id, bad, root); !errors.Is(e, ErrInvalid) {
		t.Fatal(e)
	}
	if _, e := s.Run(ctx, "project", id, req); !errors.Is(e, ErrInvalid) {
		t.Fatal(e)
	}
	if calls != 0 {
		t.Fatal("invalid grants billed")
	}
	a, e := s.RunWithRepository(ctx, "project", id, req, root)
	if e != nil || a.Status != "completed" || calls != 2 || !strings.Contains(a.Response, "denied") {
		t.Fatal(a, e)
	}
}
func TestRepositoryBoundedAndUncertain(t *testing.T) {
	root := repoFixture(t)
	calls := 0
	s := repoStore(t, func(r *http.Request) (*http.Response, error) {
		calls++
		return toolReply(string(rune('a'+calls)), "read_file", `{"path":"README.md"}`, ""), nil
	})
	req := repoReq("limit", "dev", "read")
	id := Identity{ID: "dev"}
	a, e := s.RunWithRepository(context.Background(), "project", id, req, root)
	if e != nil || a.Status != "uncertain" || calls != repoRounds || a.Response != "" || a.InputTokens != 40 || a.OutputTokens != 20 {
		t.Fatal(a, e, calls)
	}
	b, e := s.RunWithRepository(context.Background(), "project", id, req, root)
	if e != nil || b != a || calls != repoRounds {
		t.Fatal("uncertain retried")
	}
}
func TestRepositoryBudgetReservesAllRounds(t *testing.T) {
	root := repoFixture(t)
	calls := 0
	s := repoStore(t, func(r *http.Request) (*http.Response, error) { calls++; return finalReply(), nil })
	st, e := s.read()
	if e != nil {
		t.Fatal(e)
	}
	p := &st.Providers[0].Provider
	p.InputMicrosPerMillion = 1000000
	p.OutputMicrosPerMillion = 1000000
	p.DailyBudgetMicros = 10000
	if e = s.write(st); e != nil {
		t.Fatal(e)
	}
	if _, e = s.RunWithRepository(context.Background(), "project", Identity{ID: "dev"}, repoReq("budget", "dev", "read"), root); !errors.Is(e, ErrBudget) || calls != 0 {
		t.Fatal(e, calls)
	}
}

func TestUnifiedRepositoryRoutingFiltersCapabilityBeforePreference(t *testing.T) {
	ctx := context.Background()
	root := repoFixture(t)
	s := New(t.TempDir())
	calls := 0
	s.client.Transport = transportFunc(func(r *http.Request) (*http.Response, error) {
		if r.Method == "GET" {
			// Flash is absent. The first advertised model cannot use tools.
			// The valid repository model must be selected before ranking.
			return mockResponse(`{"data":[{"id":"other-text"},{"id":"deepseek-v4-pro"}]}`), nil
		}
		calls++
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if body["model"] != "deepseek-v4-pro" || body["reasoning_effort"] != "none" || body["tools"] == nil {
			t.Fatal("incorrect repository dispatch")
		}
		return finalReply(), nil
	})
	if _, err := s.Save(ctx, SaveRequest{Provider: Provider{ID: "ds", Name: "DeepSeek", BaseURL: DeepSeekURL, Protocol: OpenAIChat, Enabled: true}, APIKey: "private-api-key"}); err != nil {
		t.Fatal(err)
	}
	id := Identity{ID: "dev", Name: "Developer"}
	req := repoReq("capability", id.ID, "read")
	req.Model = "other-text"
	if _, err := s.RunWithRepository(ctx, "project", id, req, root); !errors.Is(err, ErrUnavailable) || calls != 0 {
		t.Fatal("incompatible model lock was ignored", err, calls)
	}
	req.Model, req.Effort = "", ""
	r, err := s.RunWithRepository(ctx, "project", id, req, root)
	if err != nil || r.Status != "completed" || r.Model != "deepseek-v4-pro" || r.Effort != "none" || calls != 1 {
		t.Fatal(r, err, calls)
	}
}

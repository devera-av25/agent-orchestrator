package apiproviders

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"strings"
	"testing"
)

type transportFunc func(*http.Request) (*http.Response, error)

func (f transportFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func mockResponse(body string) *http.Response {
	return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body)), Header: make(http.Header)}
}
func TestDirectDeepSeek(t *testing.T) {
	ctx := context.Background()
	s := New(t.TempDir())
	calls := 0
	s.client.Transport = transportFunc(func(r *http.Request) (*http.Response, error) {
		if r.Header.Get("Authorization") != "Bearer secret" {
			t.Fatal("missing bearer")
		}
		if r.URL.Path == "/models" {
			return mockResponse(`{"data":[{"id":"deepseek-flash"},{"id":"deepseek-v4-pro"}]}`), nil
		}
		calls++
		if r.URL.Path != "/chat/completions" {
			t.Fatal(r.URL.Path)
		}
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if calls == 1 && (body["model"] != "deepseek-flash" || body["reasoning_effort"] != "none") {
			t.Fatal(body)
		}
		if calls == 2 && (body["model"] != "deepseek-v4-pro" || body["reasoning_effort"] != "high") {
			t.Fatal(body)
		}
		return mockResponse(`{"choices":[{"message":{"content":"answer"}}],"usage":{"prompt_tokens":25,"completion_tokens":10}}`), nil
	})
	p := Provider{ID: "deepseek", Name: "DeepSeek", BaseURL: DeepSeekURL, Protocol: "auto", Enabled: true, InputMicrosPerMillion: 100000, OutputMicrosPerMillion: 500000, DailyBudgetMicros: 100000, MaxOutputTokens: 512}
	reg, err := s.Save(ctx, SaveRequest{p, "secret"})
	if err != nil || len(reg.Providers) != 1 || len(reg.Providers[0].Models) != 2 {
		t.Fatal(reg, err)
	}
	pub, _ := json.Marshal(reg)
	if strings.Contains(string(pub), "secret") {
		t.Fatal("credential leaked")
	}
	file, _ := os.Stat(s.path())
	if file.Mode().Perm() != 0600 {
		t.Fatal(file.Mode())
	}
	if calls != 0 {
		t.Fatal("discovery billed inference")
	}
	identity := Identity{ID: "developer", Name: "Developer", Role: "Developer"}
	req := Request{ID: "one", MemberID: identity.ID, Text: "hello"}
	if _, err = s.Run(ctx, "project", identity, req); !errors.Is(err, ErrInvalid) {
		t.Fatal(err)
	}
	req.AllowMetered = true
	a, err := s.Run(ctx, "project", identity, req)
	if err != nil || a.Status != "completed" {
		t.Fatal(a, err)
	}
	again, err := s.Run(ctx, "project", identity, req)
	if err != nil || again != a || calls != 1 {
		t.Fatal(again, err, calls)
	}
	req.Text = "different"
	if _, err = s.Run(ctx, "project", identity, req); !errors.Is(err, ErrConflict) {
		t.Fatal(err)
	}
	req.ID = "two"
	req.Text = "review architecture"
	b, err := s.Run(ctx, "project", identity, req)
	if err != nil || b.Status != "completed" || calls != 2 {
		t.Fatal(b, err)
	}
	req.ID = "three"
	req.Model = "not-advertised"
	if _, err = s.Run(ctx, "project", identity, req); !errors.Is(err, ErrUnavailable) {
		t.Fatal(err)
	}
	restarted := New(s.dir)
	hist, err := restarted.History("project")
	if err != nil || len(hist.Receipts) != 2 {
		t.Fatal(hist, err)
	}
	other, _ := restarted.History("other")
	if len(other.Receipts) != 0 {
		t.Fatal(other)
	}
	if _, err = restarted.Disable("deepseek"); err != nil {
		t.Fatal(err)
	}
	st, err := restarted.read()
	if err != nil || st.Providers[0].APIKey != "" || len(st.Receipts) != 2 {
		t.Fatal("disable/persistence failed")
	}
}
func TestBudgetAndUncertainNoRetry(t *testing.T) {
	ctx := context.Background()
	s := New(t.TempDir())
	calls := 0
	s.client.Transport = transportFunc(func(r *http.Request) (*http.Response, error) {
		if r.Method == "GET" {
			return mockResponse(`{"data":[{"id":"text"}]}`), nil
		}
		calls++
		return nil, errors.New("network failure")
	})
	p := Provider{ID: "custom", Name: "API", BaseURL: "https://example.invalid/v1", Protocol: OpenAIChat, Enabled: true, InputMicrosPerMillion: 1000000, OutputMicrosPerMillion: 1000000, DailyBudgetMicros: 1, MaxOutputTokens: 100}
	if _, err := s.Save(ctx, SaveRequest{p, "key"}); err != nil {
		t.Fatal(err)
	}
	id := Identity{ID: "qa", Name: "QA", Role: "QA"}
	req := Request{ID: "a", MemberID: "qa", Text: "test", AllowMetered: true}
	if _, err := s.Run(ctx, "project", id, req); !errors.Is(err, ErrBudget) || calls != 0 {
		t.Fatal(err, calls)
	}
	p.DailyBudgetMicros = 10000
	if _, err := s.Save(ctx, SaveRequest{p, "key"}); err != nil {
		t.Fatal(err)
	}
	r, err := s.Run(ctx, "project", id, req)
	if err != nil || r.Status != "uncertain" || r.ReservedMicros == 0 {
		t.Fatal(r, err)
	}
	r, err = New(s.dir).Run(ctx, "project", id, req)
	if err != nil || r.Status != "uncertain" || calls != 1 {
		t.Fatal(r, err, calls)
	}
}
func TestAnthropicProtocol(t *testing.T) {
	s := New(t.TempDir())
	s.client.Transport = transportFunc(func(r *http.Request) (*http.Response, error) {
		if r.Header.Get("x-api-key") != "key" || r.Header.Get("Authorization") != "" {
			t.Fatal("wrong authentication")
		}
		if r.Method == "GET" {
			return mockResponse(`{"data":[{"id":"a"}]}`), nil
		}
		if r.URL.Path != "/v1/messages" {
			t.Fatal(r.URL.Path)
		}
		return mockResponse(`{"content":[{"type":"text","text":"ok"}],"usage":{"input_tokens":3,"output_tokens":4,"cache_read_input_tokens":5}}`), nil
	})
	p := Provider{ID: "anthropic", Name: "Custom", BaseURL: "https://example.invalid/v1", Protocol: Anthropic, Enabled: true, InputMicrosPerMillion: 1000000, OutputMicrosPerMillion: 1000000, DailyBudgetMicros: 10000, MaxOutputTokens: 100}
	if _, err := s.Save(context.Background(), SaveRequest{p, "key"}); err != nil {
		t.Fatal(err)
	}
	r, err := s.Run(context.Background(), "project", Identity{ID: "qa", Name: "QA", Role: "QA"}, Request{ID: "a", MemberID: "qa", Text: "test", AllowMetered: true})
	if err != nil || r.InputTokens != 8 || r.OutputTokens != 4 || r.Response != "ok" {
		t.Fatal(r, err)
	}
}

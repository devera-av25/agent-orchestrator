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
		if calls == 1 && (body["model"] != "deepseek-flash" || body["reasoning_effort"] != "none" || body["thinking"].(map[string]any)["type"] != "disabled") {
			t.Fatal(body)
		}
		if calls == 2 && (body["model"] != "deepseek-v4-pro" || body["reasoning_effort"] != "high" || body["thinking"].(map[string]any)["type"] != "enabled") {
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

func TestProviderDefaultsAndOptionalBudget(t *testing.T) {
	ctx := context.Background()
	s := New(t.TempDir())
	calls := 0
	longAnswer := strings.Repeat("a", 20000)
	s.client.Transport = transportFunc(func(r *http.Request) (*http.Response, error) {
		if r.Method == "GET" {
			return mockResponse(`{"data":[{"id":"deepseek-flash","max_output_tokens":131072}]}`), nil
		}
		calls++
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if _, ok := body["max_tokens"]; ok {
			t.Fatal("provider default was overridden", body)
		}
		return mockResponse(`{"choices":[{"message":{"content":"` + longAnswer + `"}}],"usage":{"prompt_tokens":25,"completion_tokens":10}}`), nil
	})
	p := Provider{ID: "deepseek", Name: "DeepSeek", BaseURL: DeepSeekURL, Protocol: OpenAIChat, Enabled: true}
	if _, err := s.Save(ctx, SaveRequest{p, "key"}); err != nil {
		t.Fatal(err)
	}
	id := Identity{ID: "qa", Name: "QA", Role: "QA"}
	req := Request{ID: "a", MemberID: "qa", Text: "test", AllowMetered: true}
	r, err := s.Run(ctx, "project", id, req)
	if err != nil || r.Status != "completed" || r.Response != longAnswer || r.EstimatedMicros != 0 || r.InputTokens != 25 || r.OutputTokens != 10 || calls != 1 {
		t.Fatal(err, r.Status, len(r.Response), r.EstimatedMicros, calls)
	}
	p.DailyBudgetMicros = 10000
	if _, err := s.Save(ctx, SaveRequest{p, "key"}); err != nil {
		t.Fatal(err)
	}
	req.ID = "b"
	if _, err := s.Run(ctx, "project", id, req); !errors.Is(err, ErrBudgetUnknown) || calls != 1 {
		t.Fatal(err, calls)
	}
	p.InputMicrosPerMillion = 1
	p.OutputMicrosPerMillion = 1
	if _, err := s.Save(ctx, SaveRequest{p, "key"}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Run(ctx, "project", id, req); !errors.Is(err, ErrBudgetUnknown) || calls != 1 {
		t.Fatal("unaccounted earlier usage", err, calls)
	}
}

func TestProviderDefaultsAnthropicRequiredLimit(t *testing.T) {
	ctx := context.Background()
	s := New(t.TempDir())
	calls := 0
	advertised := false
	s.client.Transport = transportFunc(func(r *http.Request) (*http.Response, error) {
		if r.Method == "GET" {
			if advertised {
				return mockResponse(`{"data":[{"id":"a","max_tokens":64000}]}`), nil
			}
			return mockResponse(`{"data":[{"id":"a"}]}`), nil
		}
		calls++
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if body["max_tokens"] != float64(64000) {
			t.Fatal("did not use advertised limit", body)
		}
		return mockResponse(`{"content":[{"type":"text","text":"ok"}],"usage":{"input_tokens":3,"output_tokens":4}}`), nil
	})
	p := Provider{ID: "anthropic", Name: "Custom", BaseURL: "https://example.invalid/v1", Protocol: Anthropic, Enabled: true}
	id := Identity{ID: "qa", Name: "QA", Role: "QA"}
	req := Request{ID: "a", MemberID: "qa", Text: "test", AllowMetered: true}
	if _, err := s.Save(ctx, SaveRequest{p, "key"}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Run(ctx, "project", id, req); !errors.Is(err, ErrOutputLimit) || calls != 0 {
		t.Fatal(err, calls)
	}
	advertised = true
	if _, err := s.Save(ctx, SaveRequest{p, "key"}); err != nil {
		t.Fatal(err)
	}
	if r, err := s.Run(ctx, "project", id, req); err != nil || r.Status != "completed" || calls != 1 {
		t.Fatal(r, err, calls)
	}
}

func TestProviderDefaultsBudgetWithAdvertisedBound(t *testing.T) {
	ctx := context.Background()
	s := New(t.TempDir())
	calls := 0
	s.client.Transport = transportFunc(func(r *http.Request) (*http.Response, error) {
		if r.Method == "GET" {
			return mockResponse(`{"data":[{"id":"text","max_output_tokens":1000}]}`), nil
		}
		calls++
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if _, ok := body["max_tokens"]; ok {
			t.Fatal("local override unexpectedly supplied")
		}
		return mockResponse(`{"choices":[{"message":{"content":"ok"}}],"usage":{"prompt_tokens":10,"completion_tokens":20}}`), nil
	})
	p := Provider{ID: "custom", Name: "Custom", BaseURL: "https://example.invalid/v1", Protocol: OpenAIChat, Enabled: true, InputMicrosPerMillion: 1000000, OutputMicrosPerMillion: 1000000, DailyBudgetMicros: 1}
	id := Identity{ID: "qa", Name: "QA", Role: "QA"}
	req := Request{ID: "a", MemberID: "qa", Text: "test", AllowMetered: true}
	if _, err := s.Save(ctx, SaveRequest{p, "key"}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Run(ctx, "project", id, req); !errors.Is(err, ErrBudget) || calls != 0 {
		t.Fatal(err, calls)
	}
	p.DailyBudgetMicros = 10000
	if _, err := s.Save(ctx, SaveRequest{p, "key"}); err != nil {
		t.Fatal(err)
	}
	if r, err := s.Run(ctx, "project", id, req); err != nil || r.EstimatedMicros != 30 || calls != 1 {
		t.Fatal(r, err, calls)
	}
}

func TestProviderContinuityRouting(t *testing.T) {
	marker := "\n\n[AO continuity context v1]\n"
	p := Provider{ID: "ds", BaseURL: DeepSeekURL, Protocol: OpenAIChat, Models: []Model{{ID: "deepseek-flash", Efforts: []string{"none", "high"}}, {ID: "deepseek-v4-pro", Efforts: []string{"none", "high"}}}}
	id := Identity{ID: "m"}
	req := Request{Text: "Recall value" + marker + "review architecture", AllowMetered: true}
	model, effort, ok := selectModel(p, req, false)
	if !ok || model.ID != "deepseek-flash" || effort != "none" {
		t.Fatal("context changed route", model, effort)
	}
	st := state{Receipts: []Receipt{
		{ProjectID: "p", MemberID: "m", Status: "completed", Text: "previous" + marker + "nested", Response: "previous reply"},
		{ProjectID: "other", MemberID: "m", Status: "completed", Text: "other project", Response: "secret"},
		{ProjectID: "p", MemberID: "other", Status: "completed", Text: "other member", Response: "secret"},
		{ProjectID: "p", MemberID: "m", Status: "uncertain", Text: "uncertain", Response: "secret"},
	}}
	messages := messagesFor(st, "p", id, req)
	if len(messages) != 4 || messages[1].Content != "previous" || messages[2].Content != "previous reply" || messages[3].Content != req.Text {
		t.Fatal("invalid continuity projection")
	}
}

func TestProviderDiscoveryCredentialEchoAndRestart(t *testing.T) {
	const key = "fixture-disposable-api-key"
	dir := t.TempDir()
	s := New(dir)
	calls := 0
	s.client.Transport = transportFunc(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.Method != "GET" || r.URL.Path != "/models" || r.Header.Get("Authorization") != "Bearer "+key {
			t.Fatal("unexpected provider access")
		}
		return mockResponse(`{"data":[{"id":"echo-` + key + `"},{"id":"deepseek-flash"}]}`), nil
	})
	p := Provider{ID: "deepseek", Name: "DeepSeek", BaseURL: DeepSeekURL, Protocol: "auto", Enabled: true}
	got, err := s.Save(context.Background(), SaveRequest{p, key})
	if err != nil || len(got.Providers) != 1 || len(got.Providers[0].Models) != 1 || got.Providers[0].Models[0].ID != "deepseek-flash" {
		t.Fatalf("unexpected public catalog: %v", err)
	}
	restarted := New(dir)
	got, err = restarted.List()
	b, _ := json.Marshal(got)
	if err != nil || strings.Contains(string(b), key) || calls != 1 {
		t.Fatal("credential leaked or unexpected request")
	}
	st, err := restarted.read()
	if err != nil || st.Providers[0].APIKey != key {
		t.Fatal("credential was not persisted")
	}
	if _, err = restarted.Disable("deepseek"); err != nil {
		t.Fatal(err)
	}
	st, err = restarted.read()
	if err != nil || st.Providers[0].APIKey != "" {
		t.Fatal("credential not removed")
	}
}

func TestUnifiedMeteredRoutesDoNotCrossAccountOrBillingBoundary(t *testing.T) {
	ctx := context.Background()
	s := New(t.TempDir())
	calls := 0
	s.client.Transport = transportFunc(func(r *http.Request) (*http.Response, error) {
		if r.Method == "GET" {
			if r.URL.Host == "api.deepseek.com" {
				return mockResponse(`{"data":[{"id":"deepseek-flash","effort":{"supported_levels":["low","high"]}},{"id":"deepseek-v4-pro"}]}`), nil
			}
			// A compatible endpoint can use the same name as a native
			// model or DeepSeek model, but cannot acquire its capabilities.
			return mockResponse(`{"data":[{"id":"deepseek-flash","effort":{"supported_levels":["high"]}}]}`), nil
		}
		calls++
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if calls != 1 || r.URL.Host != "api.deepseek.com" || r.Header.Get("Authorization") != "Bearer ds-fixture-token" ||
			body["model"] != "deepseek-v4-pro" || body["reasoning_effort"] != "max" {
			t.Fatal("incorrect dispatch")
		}
		return finalReply(), nil
	})
	for _, p := range []SaveRequest{
		{Provider: Provider{ID: "codex", Name: "Metered Codex alias", BaseURL: "https://example.invalid/v1", Protocol: OpenAIChat, Enabled: true}, APIKey: "generic-fixture-token"},
		{Provider: Provider{ID: "ds", Name: "DeepSeek", BaseURL: DeepSeekURL, Protocol: OpenAIChat, Enabled: true}, APIKey: "ds-fixture-token"},
	} {
		if _, err := s.Save(ctx, p); err != nil {
			t.Fatal(err)
		}
	}
	id := Identity{ID: "qa", Name: "QA"}
	req := Request{ID: "route", MemberID: id.ID, Text: "hello", ProviderID: "codex", Model: "deepseek-flash", Effort: "high"}
	if _, err := s.Run(ctx, "project", id, req); !errors.Is(err, ErrInvalid) || calls != 0 {
		t.Fatal("paid request without consent", err, calls)
	}
	req.AllowMetered = true
	if _, err := s.Run(ctx, "project", id, req); !errors.Is(err, ErrUnavailable) || calls != 0 {
		t.Fatal("locked account fell through or gained reasoning support", err, calls)
	}
	req.Effort = ""
	req.Model = "deepseek-v4-pro"
	if _, err := s.Run(ctx, "project", id, req); !errors.Is(err, ErrUnavailable) || calls != 0 {
		t.Fatal("locked model fell through", err, calls)
	}
	req.ProviderID, req.Model, req.Effort = "", "", "max"
	receipt, err := s.Run(ctx, "project", id, req)
	if err != nil || receipt.ProviderID != "ds" || receipt.Model != "deepseek-v4-pro" || receipt.Effort != "max" || receipt.Status != "completed" || calls != 1 {
		t.Fatal("dynamic account with independent effort lock", receipt, err, calls)
	}
	history, err := s.History("project")
	if err != nil || len(history.Receipts) != 1 {
		t.Fatal("rejected routes must not reserve a paid request", err)
	}
}

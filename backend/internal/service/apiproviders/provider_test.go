package apiproviders

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/teamidentity"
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

func TestDirectLifecycleSerializesProjectMemberAndReplaysReceipt(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	s := New(t.TempDir())
	started, release := make(chan struct{}), make(chan struct{})
	var releaseOnce sync.Once
	unblock := func() { releaseOnce.Do(func() { close(release) }) }
	defer unblock()
	var calls atomic.Int32
	s.client.Transport = transportFunc(func(r *http.Request) (*http.Response, error) {
		if r.Method == "GET" {
			return mockResponse(`{"data":[{"id":"text"}]}`), nil
		}
		calls.Add(1)
		var payload struct {
			Messages []chatMessage `json:"messages"`
		}
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			return nil, err
		}
		if payload.Messages[len(payload.Messages)-1].Content == "hold" {
			close(started)
			select {
			case <-release:
			case <-r.Context().Done():
				return nil, r.Context().Err()
			}
		}
		return finalReply(), nil
	})
	p := Provider{ID: "custom", Name: "API", BaseURL: "https://example.invalid/v1", Protocol: OpenAIChat, Enabled: true, InputMicrosPerMillion: 1000000, OutputMicrosPerMillion: 1000000, MaxOutputTokens: 100}
	if _, err := s.Save(ctx, SaveRequest{p, "fixture-token"}); err != nil {
		t.Fatal(err)
	}
	identity := Identity{ID: "qa", Name: "QA"}
	req := Request{ID: "one", MemberID: identity.ID, Text: "hold", AllowMetered: true}
	// Native admission is checked before a new direct reservation or provider call.
	s.SetNativeAdmission(func(context.Context, string) error { return teamidentity.ErrTransportBusy })
	if _, err := s.Run(ctx, "project", identity, req); !errors.Is(err, teamidentity.ErrTransportBusy) {
		t.Fatal("native work must block direct admission", err)
	}
	if history, err := s.History("project"); err != nil || len(history.Receipts) != 0 || calls.Load() != 0 {
		t.Fatal("refusal created a reservation or dispatched", history, err)
	}
	s.SetNativeAdmission(func(context.Context, string) error { return teamidentity.ErrAdmissionUnavailable })
	if _, err := s.Run(ctx, "project", identity, req); !errors.Is(err, teamidentity.ErrAdmissionUnavailable) {
		t.Fatal("unverifiable native readiness must fail closed", err)
	}
	if history, err := s.History("project"); err != nil || len(history.Receipts) != 0 || calls.Load() != 0 {
		t.Fatal("unverifiable readiness created a reservation or dispatched", history, err)
	}
	s.SetNativeAdmission(nil)
	type result struct {
		receipt Receipt
		err     error
	}
	done := make(chan result, 1)
	go func() {
		r, e := s.Run(ctx, "project", identity, req)
		done <- result{r, e}
	}()
	select {
	case <-started:
	case <-ctx.Done():
		t.Fatal("fixture never dispatched")
	}
	// Controllers construct a fresh store for each request, so the same
	// profile's active lease must be visible across store instances.
	other := New(s.dir)
	other.client.Transport = s.client.Transport
	leaseCtx, stop := context.WithTimeout(ctx, time.Second)
	defer stop()
	unlock, err := teamidentity.AcquireAdmission(leaseCtx, s.dir, "project", identity.ID)
	if err != nil {
		t.Fatal("gate held during provider I/O", err)
	}
	if !other.HasActiveTurn("project", identity.ID) || other.HasActiveTurn("another", identity.ID) || other.HasActiveTurn("project", "dev") {
		unlock()
		t.Fatal("active ownership was not correctly scoped")
	}
	unlock()
	other.SetNativeAdmission(func(context.Context, string) error { return teamidentity.ErrTransportBusy })

	history, err := other.History("project")
	if err != nil || len(history.Receipts) != 1 || history.Receipts[0].Status != "pending" || history.Receipts[0].ReservedMicros <= 0 {
		t.Fatal("live reservation missing", history, err)
	}
	if u := history.Usage.Totals; u.PendingReceipts != 1 || u.EstimatedMicros != 0 || u.OutstandingReservationMicros != history.Receipts[0].ReservedMicros || u.IncompleteUsageReceipts != 1 {
		t.Fatal("pending reservation counted as spent or missing", u)
	}
	if r, err := other.Run(ctx, "project", identity, req); err != nil || r != history.Receipts[0] || calls.Load() != 1 {
		t.Fatal("in-flight retry must recover the same receipt", r, err, calls.Load())
	}
	conflict := req
	conflict.Text = "different"
	if _, err := other.Run(ctx, "project", identity, conflict); !errors.Is(err, ErrConflict) {
		t.Fatal("changed replay must fail", err)
	}
	next := req
	next.ID, next.Text = "two", "next"
	if _, err := other.Run(ctx, "project", identity, next); !errors.Is(err, ErrBusy) || calls.Load() != 1 {
		t.Fatal("same identity must not dispatch concurrently", err, calls.Load())
	}
	if h, err := other.History("project"); err != nil || len(h.Receipts) != 1 {
		t.Fatal("busy refusal created a receipt", h, err)
	}
	other.SetNativeAdmission(nil)
	// The same global identity in another project and an independent
	// identity in this project must remain eligible for parallel work.
	if r, err := other.Run(ctx, "another", identity, next); err != nil || r.Status != "completed" {
		t.Fatal("independent project blocked", r, err)
	}
	dev := Identity{ID: "dev", Name: "Developer"}
	independent := next
	independent.ID, independent.MemberID = "three", dev.ID
	if r, err := other.Run(ctx, "project", dev, independent); err != nil || r.Status != "completed" {
		t.Fatal("independent member blocked", r, err)
	}
	unblock()
	select {
	case r := <-done:
		if r.err != nil || r.receipt.Status != "completed" {
			t.Fatal(r)
		}
	case <-ctx.Done():
		t.Fatal("fixture did not finish")
	}
	if other.HasActiveTurn("project", identity.ID) {
		t.Fatal("active owner not cleared")
	}
	if r, err := other.Run(ctx, "project", identity, req); err != nil || r.Status != "completed" || calls.Load() != 3 {
		t.Fatal("completed replay must not dispatch", r, err, calls.Load())
	}
	if h, err := other.History("project"); err != nil || h.Usage.Totals.Receipts != 2 || h.Usage.Totals.CompletedReceipts != 2 || h.Usage.Totals.InputTokens != 40 || h.Usage.Totals.OutputTokens != 14 || h.Usage.Totals.OutstandingReservationMicros != 0 {
		t.Fatal("completed retry double counted or reservation remained", h.Usage, err)
	}
	if r, err := other.Run(ctx, "project", identity, next); err != nil || r.Status != "completed" || calls.Load() != 4 {
		t.Fatal("member remained busy after completion", r, err, calls.Load())
	}
}

func TestDirectLifecycleOrphanedReservationIsUncertainWithoutRetry(t *testing.T) {
	ctx := t.Context()
	s := New(t.TempDir())
	calls := 0
	s.client.Transport = transportFunc(func(r *http.Request) (*http.Response, error) {
		if r.Method == "GET" {
			return mockResponse(`{"data":[{"id":"text"}]}`), nil
		}
		calls++
		return finalReply(), nil
	})
	p := Provider{ID: "custom", Name: "API", BaseURL: "https://example.invalid/v1", Protocol: OpenAIChat, Enabled: true, InputMicrosPerMillion: 1000000, OutputMicrosPerMillion: 1000000, DailyBudgetMicros: 1000, MaxOutputTokens: 100}
	if _, err := s.Save(ctx, SaveRequest{p, "fixture-token"}); err != nil {
		t.Fatal(err)
	}
	// Persist what a daemon leaves if stopped after reserving immediately
	// before dispatch but before it can record a terminal result.
	st, err := s.read()
	if err != nil {
		t.Fatal(err)
	}
	reservation := Receipt{ID: "interrupted", ProjectID: "project", MemberID: "qa", ProviderID: p.ID, Model: "text", Text: "task", Status: "pending", CreatedAt: s.now().UTC().Format(time.RFC3339Nano), ReservedMicros: 1000}
	st.Receipts = append(st.Receipts, reservation)
	if err := s.write(st); err != nil {
		t.Fatal(err)
	}
	reopened := New(s.dir)
	reopened.client.Transport = s.client.Transport
	h, err := reopened.History("project")
	if err != nil || len(h.Receipts) != 1 || h.Receipts[0].Status != "uncertain" || h.Receipts[0].ReservedMicros != reservation.ReservedMicros {
		t.Fatal("orphaned reservation was not projected safely", h, err)
	}
	identity := Identity{ID: "qa", Name: "QA"}
	req := Request{ID: reservation.ID, MemberID: identity.ID, Text: reservation.Text, AllowMetered: true}
	if r, err := reopened.Run(ctx, "project", identity, req); err != nil || r != h.Receipts[0] || calls != 0 {
		t.Fatal("restart retried or lost the reservation", r, err, calls)
	}
	if h, err := reopened.History("other"); err != nil || len(h.Receipts) != 0 {
		t.Fatal("cross-project receipt exposure", h, err)
	}
	req.ID = "new-request"
	if _, err := reopened.Run(ctx, "project", identity, req); !errors.Is(err, ErrBudget) || calls != 0 {
		t.Fatal("orphaned reservation no longer enforced", err, calls)
	}
	// The durable reservation stays unchanged; pending/uncertain is a
	// derived view of ownership and not a second receipt or migration.
	raw, err := reopened.read()
	if err != nil || len(raw.Receipts) != 1 || raw.Receipts[0] != reservation {
		t.Fatal("durable receipt changed during recovery", err)
	}
}

func TestProviderContinuityDaemonProjection(t *testing.T) {
	ctx := t.Context()
	s := New(t.TempDir())
	calls := 0
	s.client.Transport = transportFunc(func(r *http.Request) (*http.Response, error) {
		if r.Method == "GET" {
			return mockResponse(`{"data":[{"id":"deepseek-flash"}]}`), nil
		}
		calls++
		var body struct {
			Messages []chatMessage `json:"messages"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if got := body.Messages[len(body.Messages)-1].Content; !strings.Contains(got, "verified native answer") || strings.Contains(got, "nested secret") {
			t.Fatalf("provider got %q", got)
		}
		return mockResponse(`{"choices":[{"message":{"content":"fixture response"}}],"usage":{"prompt_tokens":50,"completion_tokens":10}}`), nil
	})
	p := Provider{ID: "ds", Name: "DeepSeek", BaseURL: DeepSeekURL, Protocol: "auto", Enabled: true, MaxOutputTokens: 100, InputMicrosPerMillion: 1000000, OutputMicrosPerMillion: 1000000, DailyBudgetMicros: 10000}
	if _, err := s.Save(ctx, SaveRequest{p, "key"}); err != nil {
		t.Fatal(err)
	}
	id := Identity{ID: "qa", Name: "QA"}
	req := Request{ID: "a", MemberID: "qa", Text: "Read-only follow-up" + teamidentity.ContinuityMarker + `{"sourceSession":"p1-1","sourceHarness":"codex","channel":"group"}`, AllowMetered: true}
	if _, err := s.Run(ctx, "project", id, req); !errors.Is(err, teamidentity.ErrContinuity) {
		t.Fatal(err)
	}
	checks := 0
	s.SetNativeContinuity(func(_ context.Context, member string, ref teamidentity.ContinuityReference) ([]teamidentity.ContinuityExchange, error) {
		checks++
		if member != "qa" || ref.SourceSession != "p1-1" || ref.SourceHarness != "codex" || ref.Channel != "group" {
			return nil, teamidentity.ErrContinuity
		}
		return []teamidentity.ContinuityExchange{{Request: "historical task" + teamidentity.ContinuityMarker + "nested secret", Response: "verified native answer"}}, nil
	})
	for i, text := range []string{
		"Read-only" + teamidentity.ContinuityMarker + `{"sourceSession":"foreign","sourceHarness":"codex","channel":"group"}`,
		"Read-only" + teamidentity.ContinuityMarker + `{"sourceSession":"p1-1","sourceHarness":"codex","channel":"direct"}`,
		"Read-only" + teamidentity.ContinuityMarker + `{"sourceSession":"p1-1","sourceHarness":"codex","channel":"group","exchanges":[{"request":"fake","response":"fake"}]}`,
	} {
		bad := req
		bad.ID = fmt.Sprintf("bad%d", i)
		bad.Text = text
		if _, err := s.Run(ctx, "project", id, bad); !errors.Is(err, teamidentity.ErrContinuity) {
			t.Fatal(err)
		}
	}
	if h, _ := s.History("project"); calls != 0 || len(h.Receipts) != 0 {
		t.Fatal("invalid context spent or reserved", calls, h)
	}
	r, err := s.Run(ctx, "project", id, req)
	if err != nil || r.Status != "completed" || r.Text != req.Text || calls != 1 || r.ReservedMicros <= 0 {
		t.Fatal(r, err, calls)
	}
	restarted := New(s.dir)
	if replay, err := restarted.Run(ctx, "project", id, req); err != nil || replay != r || checks != 2 || calls != 1 {
		t.Fatal("retry reprojected or resent", replay, err, checks, calls)
	}
	req.Text += "changed"
	if _, err := restarted.Run(ctx, "project", id, req); !errors.Is(err, ErrConflict) {
		t.Fatal(err)
	}
}

func TestReceiptContinuityScope(t *testing.T) {
	s := New(t.TempDir())
	base := Receipt{ID: "source", ProjectID: "own", MemberID: "qa", ProviderID: "ds", Status: "completed", Text: "own task", Response: "own result", CreatedAt: "2027-01-02T00:00:00Z"}
	otherProject := base
	otherProject.ID = "foreign"
	otherProject.ProjectID = "foreign"
	otherProject.Response = "foreign result"
	otherMember := base
	otherMember.ID = "member"
	otherMember.MemberID = "other"
	otherProvider := base
	otherProvider.ID = "provider"
	otherProvider.ProviderID = "other"
	uncertain := base
	uncertain.ID = "uncertain"
	uncertain.Status = "uncertain"
	repo := base
	repo.ID = "repo"
	repo.Text = `/repo {"mode":"read","files":["README.md"]}` + "\nreview"
	if err := s.write(state{Receipts: []Receipt{otherProject, otherMember, otherProvider, uncertain, repo, base}}); err != nil {
		t.Fatal(err)
	}
	ref := teamidentity.ContinuityReference{SourceReceipt: "source", SourceProvider: "ds", Channel: "group"}
	got, err := s.ReceiptContinuity("own", "qa", ref)
	if err != nil || len(got) != 1 || got[0].Response != "own result" {
		t.Fatal(got, err)
	}
	for _, id := range []string{"foreign", "member", "provider", "uncertain", "repo", "missing"} {
		bad := ref
		bad.SourceReceipt = id
		if _, err := s.ReceiptContinuity("own", "qa", bad); !errors.Is(err, teamidentity.ErrContinuity) {
			t.Fatalf("accepted %s: %v", id, err)
		}
	}
	ref.Channel = "direct"
	if _, err := s.ReceiptContinuity("own", "qa", ref); !errors.Is(err, teamidentity.ErrContinuity) {
		t.Fatal(err)
	}
	ref.Channel = "group"
	mu.Lock()
	activeTurns[s.turnScope("own", "qa")] = "new"
	mu.Unlock()
	defer func() { mu.Lock(); delete(activeTurns, s.turnScope("own", "qa")); mu.Unlock() }()
	if _, err := s.ReceiptContinuity("own", "qa", ref); !errors.Is(err, teamidentity.ErrContinuity) {
		t.Fatal("busy source accepted", err)
	}
}

func TestProjectUsageFullLedgerAndRestart(t *testing.T) {
	s := New(t.TempDir())
	day := "2027-01-02T23:59:00-01:00"
	var receipts []Receipt
	for i := range 105 {
		receipts = append(receipts, Receipt{ID: fmt.Sprintf("r%d", i), ProjectID: "p", MemberID: "qa", ProviderID: "api", Model: "text", Status: "completed", CreatedAt: day, InputTokens: 10, OutputTokens: 2, EstimatedMicros: 7, ReservedMicros: 50})
	}
	receipts = append(receipts,
		Receipt{ID: "pending", ProjectID: "p", MemberID: "dev", ProviderID: "api", Model: "text", Status: "pending", CreatedAt: day, ReservedMicros: 80},
		Receipt{ID: "partial", ProjectID: "p", MemberID: "dev", ProviderID: "api", Model: "text", Status: "uncertain", CreatedAt: day, InputTokens: 3, OutputTokens: 1, EstimatedMicros: 5, ReservedMicros: 40},
		Receipt{ID: "unknown-price", ProjectID: "p", MemberID: "qa", ProviderID: "other", Model: "text", Status: "completed", CreatedAt: day, InputTokens: 4, OutputTokens: 2},
		Receipt{ID: "unknown-reservation", ProjectID: "p", MemberID: "dev", ProviderID: "other", Model: "other", Status: "uncertain"},
		Receipt{ID: "r0", ProjectID: "foreign", Status: "completed", InputTokens: 100, OutputTokens: 100, EstimatedMicros: 100})
	if err := s.write(state{Receipts: receipts}); err != nil {
		t.Fatal(err)
	}
	// An orphaned pending receipt is uncertainty, not a new execution.
	h, err := New(s.dir).History("p")
	if err != nil || len(h.Receipts) != 100 {
		t.Fatal("history window", len(h.Receipts), err)
	}
	want := UsageTotals{Receipts: 109, CompletedReceipts: 106, UncertainReceipts: 3, InputTokens: 1057, OutputTokens: 213, IncompleteUsageReceipts: 3, EstimatedMicros: 740, UnknownEstimateReceipts: 3, OutstandingReservationMicros: 120, UnknownReservationReceipts: 1}
	if h.Usage.Totals != want {
		t.Fatalf("full ledger totals: got %+v want %+v", h.Usage.Totals, want)
	}
	if len(h.Usage.Rows) != 4 || h.Usage.Rows[0].Day != "" || h.Usage.Rows[1].Day != "2027-01-03" {
		t.Fatal(h.Usage.Rows)
	}
	var recombined UsageTotals
	for _, row := range h.Usage.Rows {
		recombined.Receipts += row.Totals.Receipts
		recombined.InputTokens += row.Totals.InputTokens
		recombined.OutputTokens += row.Totals.OutputTokens
		recombined.EstimatedMicros += row.Totals.EstimatedMicros
	}
	if recombined.Receipts != want.Receipts || recombined.InputTokens != want.InputTokens || recombined.OutputTokens != want.OutputTokens || recombined.EstimatedMicros != want.EstimatedMicros {
		t.Fatal(recombined)
	}
	other, err := s.History("foreign")
	if err != nil || other.Usage.Totals.Receipts != 1 || other.Usage.Totals.InputTokens != 100 {
		t.Fatal(other, err)
	}
	// Duplicate IDs inside one project indicate a corrupt ledger; do not report
	// or admit work on a silently doubled or truncated ledger.
	if err := s.write(state{Receipts: append(receipts, receipts[0])}); err != nil {
		t.Fatal(err)
	}
	if _, err := New(s.dir).History("p"); !errors.Is(err, ErrUnavailable) {
		t.Fatal("duplicate receipt accepted", err)
	}
}

func TestUsagePreservedOnUnusableReply(t *testing.T) {
	s := New(t.TempDir())
	var response string
	s.client.Transport = transportFunc(func(r *http.Request) (*http.Response, error) {
		if r.Method == "GET" {
			return mockResponse(`{"data":[{"id":"text"}]}`), nil
		}
		return mockResponse(response), nil
	})
	p := Provider{ID: "api", Name: "API", BaseURL: "https://example.invalid", Protocol: OpenAIChat, Enabled: true, InputMicrosPerMillion: 1000000, OutputMicrosPerMillion: 1000000, MaxOutputTokens: 100}
	if _, err := s.Save(t.Context(), SaveRequest{p, "fixture-key"}); err != nil {
		t.Fatal(err)
	}
	identity := Identity{ID: "qa", Name: "QA"}
	for i, tc := range []struct {
		response      string
		input, output int64
	}{
		{`{"choices":[],"usage":{"prompt_tokens":25,"completion_tokens":7}}`, 25, 7},
		{`{"choices":[{"message":{"content":"answer"}}],"usage":{"prompt_tokens":25}}`, 0, 0},
		{`{"choices":[{"message":{"content":"answer"}}],"usage":{"prompt_tokens":-10,"completion_tokens":7}}`, 0, 0},
	} {
		response = tc.response
		r, err := s.Run(t.Context(), "p", identity, Request{ID: fmt.Sprintf("r%d", i), MemberID: "qa", Text: "task", AllowMetered: true})
		if err != nil || r.Status != "uncertain" || r.InputTokens != tc.input || r.OutputTokens != tc.output {
			t.Fatal(r, err)
		}
	}
	h, err := New(s.dir).History("p")
	if err != nil || h.Usage.Totals.InputTokens != 25 || h.Usage.Totals.OutputTokens != 7 || h.Usage.Totals.EstimatedMicros != 32 || h.Usage.Totals.IncompleteUsageReceipts != 3 || h.Usage.Totals.UnknownEstimateReceipts != 2 {
		t.Fatal(h.Usage, err)
	}
}

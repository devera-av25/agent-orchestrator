package apiproviders

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	DeepSeekURL = "https://api.deepseek.com"
	OpenAIChat  = "openai-chat"
	Anthropic   = "anthropic-messages"
	maxResponse = 2 << 20
)

var (
	mu             sync.Mutex
	idPattern      = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,128}$`)
	complexTask    = regexp.MustCompile(`(?i)\b(architecture|security|complex|debug|design|analy[sz]e|review|migration|tradeoffs?|refactor)\b`)
	ErrInvalid     = errors.New("invalid API provider configuration or request")
	ErrBudget      = errors.New("API provider local budget or request limit reached")
	ErrUnavailable = errors.New("API provider unavailable or no advertised model satisfies the request")
	ErrConflict    = errors.New("request identifier already used for a different request")
	ErrProvider    = errors.New("provider request failed; no automatic retry")
)

type Model struct {
	ID              string   `json:"id"`
	Efforts         []string `json:"efforts"`
	MaxOutputTokens int      `json:"maxOutputTokens"`
}
type Provider struct {
	ID                     string  `json:"id"`
	Name                   string  `json:"name"`
	BaseURL                string  `json:"baseUrl"`
	Protocol               string  `json:"protocol"`
	Enabled                bool    `json:"enabled"`
	Models                 []Model `json:"models"`
	InputMicrosPerMillion  int64   `json:"inputMicrosPerMillion"`
	OutputMicrosPerMillion int64   `json:"outputMicrosPerMillion"`
	DailyBudgetMicros      int64   `json:"dailyBudgetMicros"`
	MaxOutputTokens        int     `json:"maxOutputTokens"`
}
type SaveRequest struct {
	Provider Provider `json:"provider"`
	APIKey   string   `json:"apiKey"`
}
type storedProvider struct {
	Provider
	APIKey string `json:"apiKey"`
}
type Registry struct {
	Providers []Provider `json:"providers"`
}
type Request struct {
	ID           string `json:"id"`
	MemberID     string `json:"memberId"`
	ProviderID   string `json:"providerId"`
	Model        string `json:"model"`
	Effort       string `json:"effort"`
	Text         string `json:"text"`
	AllowMetered bool   `json:"allowMetered"`
}
type Identity struct {
	ID           string
	Name         string
	Role         string
	Instructions string
}
type Receipt struct {
	ID                string `json:"id"`
	ProjectID         string `json:"projectId"`
	MemberID          string `json:"memberId"`
	MemberName        string `json:"memberName"`
	ProviderID        string `json:"providerId"`
	ProviderName      string `json:"providerName"`
	Model             string `json:"model"`
	Effort            string `json:"effort"`
	Text              string `json:"text"`
	Response          string `json:"response"`
	Status            string `json:"status"`
	CreatedAt         string `json:"createdAt"`
	ReservedMicros    int64  `json:"reservedMicros"`
	EstimatedMicros   int64  `json:"estimatedMicros"`
	InputTokens       int64  `json:"inputTokens"`
	OutputTokens      int64  `json:"outputTokens"`
	RequestedProvider string `json:"requestedProvider"`
	RequestedModel    string `json:"requestedModel"`
	RequestedEffort   string `json:"requestedEffort"`
}
type History struct {
	Receipts []Receipt `json:"receipts"`
}
type state struct {
	Providers []storedProvider `json:"providers"`
	Receipts  []Receipt        `json:"receipts"`
}
type Store struct {
	dir    string
	client *http.Client
	now    func() time.Time
}

func New(dir string) *Store {
	return &Store{dir: dir, client: &http.Client{Timeout: 90 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}, now: time.Now}
}
func (s *Store) path() string { return filepath.Join(s.dir, "api-providers.json") }
func (s *Store) read() (state, error) {
	var st state
	if !filepath.IsAbs(s.dir) {
		return st, ErrUnavailable
	}
	f, err := os.Open(s.path())
	if os.IsNotExist(err) {
		return st, nil
	}
	if err != nil {
		return st, ErrUnavailable
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || info.Mode().Perm()&0077 != 0 || info.Size() > 64<<20 {
		return st, ErrUnavailable
	}
	if err = json.NewDecoder(f).Decode(&st); err != nil {
		return state{}, ErrUnavailable
	}
	return st, nil
}
func (s *Store) write(st state) error {
	if err := os.MkdirAll(s.dir, 0700); err != nil {
		return ErrUnavailable
	}
	f, err := os.CreateTemp(s.dir, ".api-providers-*")
	if err != nil {
		return ErrUnavailable
	}
	defer os.Remove(f.Name())
	err = json.NewEncoder(f).Encode(st)
	if err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err == nil {
		err = os.Rename(f.Name(), s.path())
	}
	if err != nil {
		return ErrUnavailable
	}
	d, err := os.Open(s.dir)
	if err != nil {
		return ErrUnavailable
	}
	defer d.Close()
	if err := d.Sync(); err != nil {
		return ErrUnavailable
	}
	return nil
}
func public(st state) Registry {
	out := Registry{Providers: []Provider{}}
	for _, p := range st.Providers {
		out.Providers = append(out.Providers, p.Provider)
	}
	return out
}
func (s *Store) List() (Registry, error) {
	mu.Lock()
	defer mu.Unlock()
	st, err := s.read()
	return public(st), err
}
func (s *Store) History(project string) (History, error) {
	mu.Lock()
	defer mu.Unlock()
	st, err := s.read()
	out := History{Receipts: []Receipt{}}
	for _, r := range st.Receipts {
		if r.ProjectID == project {
			out.Receipts = append(out.Receipts, r)
		}
	}
	if len(out.Receipts) > 100 {
		out.Receipts = out.Receipts[len(out.Receipts)-100:]
	}
	return out, err
}
func isDeepSeek(p Provider) bool { return p.BaseURL == DeepSeekURL || p.BaseURL == DeepSeekURL+"/v1" }
func validate(p *Provider) error {
	p.Name = strings.TrimSpace(p.Name)
	p.BaseURL = strings.TrimRight(strings.TrimSpace(p.BaseURL), "/")
	u, err := url.Parse(p.BaseURL)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || len(p.BaseURL) > 512 || !idPattern.MatchString(p.ID) || p.Name == "" || len(p.Name) > 80 {
		return ErrInvalid
	}
	if p.Protocol == "auto" && isDeepSeek(*p) {
		p.Protocol = OpenAIChat
	}
	if p.Protocol != OpenAIChat && p.Protocol != Anthropic {
		return ErrInvalid
	}
	if isDeepSeek(*p) && p.Protocol != OpenAIChat {
		return ErrInvalid
	}
	if p.InputMicrosPerMillion < 1 || p.InputMicrosPerMillion > 1e9 || p.OutputMicrosPerMillion < 1 || p.OutputMicrosPerMillion > 1e9 || p.DailyBudgetMicros < 1 || p.DailyBudgetMicros > 1e9 || p.MaxOutputTokens < 1 || p.MaxOutputTokens > 8192 {
		return ErrInvalid
	}
	return nil
}

func (s *Store) call(ctx context.Context, p storedProvider, method, path string, body any, out any) error {
	var reader io.Reader
	if body != nil {
		data, err := json.Marshal(body)
		if err != nil {
			return ErrInvalid
		}
		reader = bytes.NewReader(data)
	}
	req, err := http.NewRequestWithContext(ctx, method, p.BaseURL+path, reader)
	if err != nil {
		return ErrInvalid
	}
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if p.Protocol == Anthropic {
		req.Header.Set("x-api-key", p.APIKey)
		req.Header.Set("anthropic-version", "2023-06-01")
	} else {
		req.Header.Set("Authorization", "Bearer "+p.APIKey)
	}
	res, err := s.client.Do(req)
	if err != nil {
		return ErrProvider
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return fmt.Errorf("%w (HTTP %d)", ErrProvider, res.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(res.Body, maxResponse+1))
	if err != nil || len(raw) > maxResponse || json.Unmarshal(raw, out) != nil {
		return ErrProvider
	}
	return nil
}
func (s *Store) discover(ctx context.Context, p storedProvider) ([]Model, error) {
	var response struct {
		Data []struct {
			ID               string   `json:"id"`
			MaxOutput        int      `json:"max_output_tokens"`
			OutputModalities []string `json:"output_modalities"`
			Effort           struct {
				Supported []string `json:"supported_levels"`
			} `json:"effort"`
		} `json:"data"`
	}
	if err := s.call(ctx, p, http.MethodGet, "/models", nil, &response); err != nil {
		return nil, err
	}
	models := []Model{}
	seen := map[string]bool{}
	for _, m := range response.Data {
		if m.ID == "" || len(m.ID) > 256 || strings.ContainsAny(m.ID, " \t\r\n\x00") || seen[m.ID] {
			continue
		}
		if len(m.OutputModalities) > 0 {
			text := false
			for _, v := range m.OutputModalities {
				if v == "text" {
					text = true
				}
			}
			if !text {
				continue
			}
		}
		item := Model{ID: m.ID, Efforts: []string{}, MaxOutputTokens: m.MaxOutput}
		if isDeepSeek(p.Provider) {
			item.Efforts = append(item.Efforts, "none")
			for _, e := range m.Effort.Supported {
				if e == "low" || e == "high" || e == "max" {
					item.Efforts = append(item.Efforts, e)
				}
			}
			if len(item.Efforts) == 1 && (m.ID == "deepseek-flash" || m.ID == "deepseek-v4-pro") {
				item.Efforts = append(item.Efforts, "low", "high", "max")
			}
		}
		seen[m.ID] = true
		models = append(models, item)
		if len(models) >= 100 {
			break
		}
	}
	if len(models) == 0 {
		return nil, ErrUnavailable
	}
	return models, nil
}
func (s *Store) Save(ctx context.Context, req SaveRequest) (Registry, error) {
	p := storedProvider{Provider: req.Provider, APIKey: strings.TrimSpace(req.APIKey)}
	if err := validate(&p.Provider); err != nil {
		return Registry{}, err
	}
	if p.APIKey == "" || len(p.APIKey) > 4096 || strings.ContainsAny(p.APIKey, "\r\n\x00") {
		return Registry{}, ErrInvalid
	}
	models, err := s.discover(ctx, p)
	if err != nil {
		return Registry{}, err
	}
	p.Models = models
	mu.Lock()
	defer mu.Unlock()
	st, err := s.read()
	if err != nil {
		return Registry{}, err
	}
	found := false
	for i, old := range st.Providers {
		if old.ID == p.ID {
			st.Providers[i] = p
			found = true
			break
		}
	}
	if !found {
		if len(st.Providers) >= 32 {
			return Registry{}, ErrBudget
		}
		st.Providers = append(st.Providers, p)
	}
	if err = s.write(st); err != nil {
		return Registry{}, err
	}
	return public(st), nil
}
func (s *Store) Disable(id string) (Registry, error) {
	mu.Lock()
	defer mu.Unlock()
	st, err := s.read()
	if err != nil {
		return Registry{}, err
	}
	for i, p := range st.Providers {
		if p.ID == id {
			st.Providers[i].Enabled = false
			st.Providers[i].APIKey = ""
			if err = s.write(st); err != nil {
				return Registry{}, err
			}
			return public(st), nil
		}
	}
	return Registry{}, ErrUnavailable
}

type chatMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

func messagesFor(st state, project string, member Identity, req Request) []chatMessage {
	system := "You are " + member.Name + ", role: " + member.Role + ". You are a text-only adviser. You cannot inspect or modify repository files or run tools. Do not claim to have performed such actions. " + member.Instructions
	messages := []chatMessage{{Role: "system", Content: system}}
	var prior []Receipt
	remaining := 12000
	for i := len(st.Receipts) - 1; i >= 0 && len(prior) < 4; i-- {
		r := st.Receipts[i]
		if r.ProjectID != project || r.MemberID != member.ID || r.Status != "completed" {
			continue
		}
		size := len(r.Text) + len(r.Response)
		if size > remaining {
			break
		}
		remaining -= size
		prior = append(prior, r)
	}
	for i := len(prior) - 1; i >= 0; i-- {
		messages = append(messages, chatMessage{"user", prior[i].Text}, chatMessage{"assistant", prior[i].Response})
	}
	return append(messages, chatMessage{"user", req.Text})
}
func contains(items []string, value string) bool {
	for _, v := range items {
		if v == value {
			return true
		}
	}
	return false
}
func selectModel(p Provider, req Request) (Model, string, bool) {
	models := append([]Model(nil), p.Models...)
	if isDeepSeek(p) && req.Model == "" {
		preferred := "deepseek-flash"
		if complexTask.MatchString(req.Text) {
			preferred = "deepseek-v4-pro"
		}
		sort.SliceStable(models, func(i, j int) bool { return models[i].ID == preferred && models[j].ID != preferred })
	}
	for _, m := range models {
		if req.Model != "" && m.ID != req.Model {
			continue
		}
		effort := req.Effort
		if effort == "" && len(m.Efforts) > 0 {
			effort = "none"
			if complexTask.MatchString(req.Text) && contains(m.Efforts, "high") {
				effort = "high"
			}
		}
		if effort != "" && !contains(m.Efforts, effort) {
			continue
		}
		return m, effort, true
	}
	return Model{}, "", false
}
func estimatedCost(input, output int64, p Provider) int64 {
	return (input*p.InputMicrosPerMillion + output*p.OutputMicrosPerMillion + 999999) / 1000000
}
func usageToday(st state, id, day string) int64 {
	var total int64
	for _, r := range st.Receipts {
		if r.ProviderID == id && strings.HasPrefix(r.CreatedAt, day) {
			if r.Status == "completed" {
				total += r.EstimatedMicros
			} else {
				total += r.ReservedMicros
			}
		}
	}
	return total
}
func (s *Store) Run(ctx context.Context, project string, identity Identity, req Request) (Receipt, error) {
	req.Text = strings.TrimSpace(req.Text)
	if !req.AllowMetered || !idPattern.MatchString(req.ID) || !idPattern.MatchString(project) || identity.ID != req.MemberID || !idPattern.MatchString(identity.ID) || req.Text == "" || len(req.Text) > 8000 || len(identity.Instructions) > 4000 {
		return Receipt{}, ErrInvalid
	}
	mu.Lock()
	st, err := s.read()
	if err != nil {
		mu.Unlock()
		return Receipt{}, err
	}
	for _, r := range st.Receipts {
		if r.ProjectID == project && r.ID == req.ID {
			mu.Unlock()
			if r.MemberID != req.MemberID || r.Text != req.Text || r.RequestedProvider != req.ProviderID || r.RequestedModel != req.Model || r.RequestedEffort != req.Effort {
				return Receipt{}, ErrConflict
			}
			return r, nil
		}
	}
	if len(st.Receipts) >= 1500 {
		mu.Unlock()
		return Receipt{}, ErrBudget
	}
	messages := messagesFor(st, project, identity, req)
	var input int64 = 256
	for _, m := range messages {
		input += int64(len(m.Content) + 64)
	}
	now := s.now().UTC()
	day := now.Format("2006-01-02")
	var chosen storedProvider
	var model Model
	var effort string
	var reserve int64
	var maxOut int
	eligible := false
	for _, p := range st.Providers {
		if !p.Enabled || p.APIKey == "" || (req.ProviderID != "" && req.ProviderID != p.ID) {
			continue
		}
		m, e, ok := selectModel(p.Provider, req)
		if !ok {
			continue
		}
		eligible = true
		maximum := p.MaxOutputTokens
		if m.MaxOutputTokens > 0 && m.MaxOutputTokens < maximum {
			maximum = m.MaxOutputTokens
		}
		cost := estimatedCost(input, int64(maximum), p.Provider)
		if cost+usageToday(st, p.ID, day) > p.DailyBudgetMicros {
			continue
		}
		if chosen.ID == "" || cost < reserve {
			chosen = p
			model = m
			effort = e
			reserve = cost
			maxOut = maximum
		}
	}
	if chosen.ID == "" {
		mu.Unlock()
		if eligible {
			return Receipt{}, ErrBudget
		}
		return Receipt{}, ErrUnavailable
	}
	r := Receipt{ID: req.ID, ProjectID: project, MemberID: identity.ID, MemberName: identity.Name, ProviderID: chosen.ID, ProviderName: chosen.Name, Model: model.ID, Effort: effort, Text: req.Text, Status: "pending", CreatedAt: now.Format(time.RFC3339Nano), ReservedMicros: reserve, RequestedProvider: req.ProviderID, RequestedModel: req.Model, RequestedEffort: req.Effort}
	st.Receipts = append(st.Receipts, r)
	if err = s.write(st); err != nil {
		mu.Unlock()
		return Receipt{}, err
	}
	mu.Unlock()
	answer, in, out, callErr := s.complete(ctx, chosen, model.ID, effort, maxOut, messages)
	r.Status = "uncertain"
	if callErr == nil && in >= 0 && out >= 0 && in+out > 0 && in <= 10000000 && out <= 10000000 {
		r.Status = "completed"
		r.Response = strings.ReplaceAll(answer, chosen.APIKey, "[redacted]")
		if len(r.Response) > 16000 {
			r.Response = strings.ToValidUTF8(r.Response[:16000], "") + "…"
		}
		r.InputTokens = in
		r.OutputTokens = out
		r.EstimatedMicros = estimatedCost(in, out, chosen.Provider)
		if r.EstimatedMicros > r.ReservedMicros {
			r.ReservedMicros = r.EstimatedMicros
		}
	}
	mu.Lock()
	defer mu.Unlock()
	st, err = s.read()
	if err != nil {
		return Receipt{}, err
	}
	for i, old := range st.Receipts {
		if old.ID == r.ID && old.ProjectID == r.ProjectID {
			st.Receipts[i] = r
			return r, s.write(st)
		}
	}
	return Receipt{}, ErrUnavailable
}
func (s *Store) complete(ctx context.Context, p storedProvider, model, effort string, maxOut int, messages []chatMessage) (string, int64, int64, error) {
	body := map[string]any{"model": model, "max_tokens": maxOut, "messages": messages}
	if p.Protocol == Anthropic {
		body["system"] = messages[0].Content
		body["messages"] = messages[1:]
		var res struct {
			Content []struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"content"`
			Usage struct {
				Input      int64 `json:"input_tokens"`
				Output     int64 `json:"output_tokens"`
				CacheRead  int64 `json:"cache_read_input_tokens"`
				CacheWrite int64 `json:"cache_creation_input_tokens"`
			} `json:"usage"`
		}
		if err := s.call(ctx, p, http.MethodPost, "/messages", body, &res); err != nil {
			return "", 0, 0, err
		}
		var answer string
		for _, b := range res.Content {
			if b.Type == "text" {
				answer += b.Text
			}
		}
		if answer == "" {
			return "", 0, 0, ErrProvider
		}
		return answer, res.Usage.Input + res.Usage.CacheRead + res.Usage.CacheWrite, res.Usage.Output, nil
	}
	body["stream"] = false
	if effort != "" && isDeepSeek(p.Provider) {
		body["reasoning_effort"] = effort
	}
	var res struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
		Usage struct {
			Input  int64 `json:"prompt_tokens"`
			Output int64 `json:"completion_tokens"`
		} `json:"usage"`
	}
	if err := s.call(ctx, p, http.MethodPost, "/chat/completions", body, &res); err != nil {
		return "", 0, 0, err
	}
	if len(res.Choices) == 0 || res.Choices[0].Message.Content == "" {
		return "", 0, 0, ErrProvider
	}
	return res.Choices[0].Message.Content, res.Usage.Input, res.Usage.Output, nil
}

package executionpolicy

import (
	"errors"
	"regexp"
	"slices"
	"strings"
	"unicode/utf16"
)

var ErrNoRoute = errors.New("no advertised model satisfies the execution policy")

type Model struct {
	ID            string   `json:"id"`
	Default       bool     `json:"default"`
	Efforts       []string `json:"efforts,omitempty"`
	DefaultEffort string   `json:"defaultEffort,omitempty"`
}
type RouteRequest struct {
	Provider     string  `json:"provider"`
	Text         string  `json:"text"`
	Models       []Model `json:"models"`
	CurrentModel string  `json:"currentModel"`
	Policy       Policy  `json:"policy"`
}
type Route struct {
	Model      string `json:"model"`
	Effort     string `json:"effort,omitempty"`
	Complexity string `json:"complexity"`
}

var (
	prefix  = regexp.MustCompile(`^[A-Z][A-Z0-9-]{3,48}:\s*`)
	noEdits = regexp.MustCompile(`(?i)\b(?:do not|don.t|never) (?:modify|edit|change|write|delete) (?:any )?files\b[.!]?`)
	complex = regexp.MustCompile(`(?i)\b(security|auth(?:entication|orization)?|migration|architecture|concurrency|race condition|data loss|production|refactor|regression|implement|debug|investigate|audit|review|test|fix|modify|delete|write|deploy|commit|push)\b`)
	simple  = regexp.MustCompile(`(?i)^(?:please\s+)?(?:say|list|summari[sz]e|identify|describe|what is|what are|where is|tell me|acknowledge|hello|hi)\b`)
	light   = regexp.MustCompile(`(?i)(?:^|[-./_])(mini|nano|flash|haiku|lite|spark)(?:$|[-./_\d])`)
	variant = regexp.MustCompile(`^(.+)-(minimal|low|medium|high|xhigh)$`)
)

func classify(text string) string {
	text = strings.TrimSpace(noEdits.ReplaceAllString(prefix.ReplaceAllString(text, ""), ""))
	n := len(utf16.Encode([]rune(text)))
	if n > 1200 || complex.MatchString(text) {
		return "complex"
	}
	if n <= 320 && simple.MatchString(text) {
		return "simple"
	}
	return "standard"
}
func first(models []Model, predicate func(Model) bool) *Model {
	for _, m := range models {
		if predicate(m) {
			return &m
		}
	}
	return nil
}
func firstOf(models ...*Model) *Model {
	for _, m := range models {
		if m != nil {
			return m
		}
	}
	return nil
}
func modelDefault(m Model) bool { return m.Default }
func nonLight(m Model) bool     { return !light.MatchString(m.ID) }
func (r RouteRequest) Resolve() (Route, error) {
	if !providerValid(r.Provider) || len(r.Models) > 1000 || len(r.Text) > 128<<10 || r.Policy.Validate() != nil {
		return Route{}, ErrInvalid
	}
	p := Merge(r.Policy)
	if conflicting(p) || (p.Provider != nil && *p.Provider != r.Provider) || (p.Model != nil && p.Model.Provider != r.Provider) {
		return Route{}, ErrNoRoute
	}
	modelLock, effortLock := "", ""
	if p.Model != nil {
		modelLock = p.Model.ID
	}
	if p.Effort != nil {
		effortLock = *p.Effort
	}
	eligible, err := eligibleModels(r.Models, modelLock, effortLock, true)
	if err != nil {
		return Route{}, err
	}
	complexity := classify(r.Text)
	current := first(eligible, func(m Model) bool { return m.ID == r.CurrentModel })
	preferred := first(eligible, modelDefault)
	var model *Model
	any := first(eligible, func(Model) bool { return true })
	if p.Model != nil {
		model = any
	} else if complexity == "simple" {
		model = firstOf(first(eligible, func(m Model) bool { return light.MatchString(m.ID) }), preferred, current, any)
	} else {
		var pp, cc *Model
		if preferred != nil && nonLight(*preferred) {
			pp = preferred
		}
		if current != nil && nonLight(*current) {
			cc = current
		}
		model = firstOf(pp, cc, first(eligible, nonLight), preferred, current, any)
	}
	if model == nil {
		if p.Model == nil && p.Effort == nil && first(r.Models, func(m Model) bool { return m.ID == "default" }) != nil {
			return Route{Model: "default", Complexity: complexity}, nil
		}
		return Route{}, ErrNoRoute
	}
	if r.Provider == "agy" && p.Model == nil && p.Effort == nil && len(model.Efforts) == 0 {
		if parts := variant.FindStringSubmatch(model.ID); len(parts) == 3 {
			levels := []string{"medium", "high", "low", "minimal", "xhigh"}
			if complexity == "simple" {
				levels = []string{"minimal", "low", "medium", "high", "xhigh"}
			}
			if complexity == "complex" {
				levels = []string{"high", "xhigh", "medium", "low", "minimal"}
			}
			for _, level := range levels {
				if m := first(eligible, func(m Model) bool { return m.ID == parts[1]+"-"+level && len(m.Efforts) == 0 }); m != nil {
					model = m
					break
				}
			}
		}
	}
	effort := ""
	if p.Effort != nil {
		effort = *p.Effort
	} else {
		order := []string{"medium", "high", "low", "minimal", "adaptive", "auto", "default"}
		if complexity == "simple" {
			order = []string{"minimal", "low", "none", "off", "medium", "high", "xhigh", "max", "adaptive", "auto", "default"}
		}
		if complexity == "complex" {
			order = []string{"high", "xhigh", "max", "medium", "low", "minimal", "adaptive", "auto", "default"}
		}
		for _, level := range order {
			for _, e := range model.Efforts {
				if strings.EqualFold(e, level) {
					effort = e
					break
				}
			}
			if effort != "" {
				break
			}
		}
		if effort == "" && slices.Contains(model.Efforts, model.DefaultEffort) {
			effort = model.DefaultEffort
		}
		if effort == "" && len(model.Efforts) > 0 {
			i := len(model.Efforts) / 2
			if complexity == "simple" {
				i = 0
			} else if complexity == "complex" {
				i = len(model.Efforts) - 1
			}
			effort = model.Efforts[i]
		}
	}
	return Route{Model: model.ID, Effort: effort, Complexity: complexity}, nil
}

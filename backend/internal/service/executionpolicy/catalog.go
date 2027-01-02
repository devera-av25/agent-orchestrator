package executionpolicy

import (
	"regexp"
	"slices"
	"strings"
)

// eligibleModels is the shared catalog/lock boundary. A native session's
// "default" option is a sentinel, not a model to send to an HTTP API.
// The caller must supply a catalog scoped to the selected transport/account.
func eligibleModels(models []Model, modelLock, effortLock string, native bool) ([]Model, error) {
	if len(models) > 1000 || !validText(modelLock, 512) || !validText(effortLock, 128) {
		return nil, ErrInvalid
	}
	eligible := make([]Model, 0, len(models))
	for _, m := range models {
		if m.ID == "" || !validText(m.ID, 512) || len(m.Efforts) > 128 {
			return nil, ErrInvalid
		}
		for _, e := range m.Efforts {
			if e == "" || !validText(e, 128) {
				return nil, ErrInvalid
			}
		}
		if (native && m.ID == "default") || (modelLock != "" && m.ID != modelLock) ||
			(effortLock != "" && !slices.Contains(m.Efforts, effortLock)) {
			continue
		}
		eligible = append(eligible, m)
	}
	return eligible, nil
}

// MeteredModel attaches capabilities verified by the direct API adapter.
// These are not supplied by the renderer or inferred from a model name alone.
type MeteredModel struct {
	Model
	RepositoryTools bool
}

// MeteredRouteRequest is internal to the daemon. Native subscription
// preferences/credentials cannot authorize this transport. AccountID is the
// configured direct API account, not a native provider identifier.
type MeteredRouteRequest struct {
	AccountID, RequestedAccount string
	ModelLock, EffortLock       string
	Text                        string
	AllowMetered                bool
	DeepSeek                    bool // verified conventional endpoint + protocol
	RequireRepositoryTools      bool
	Models                      []MeteredModel
}

var meteredComplex = regexp.MustCompile(`(?i)\b(architecture|security|complex|debug|design|analy[sz]e|review|migration|tradeoffs?|refactor)\b`)

// Resolve uses the same advertised-model and independent-lock boundary as
// native routing, with adapter-specific ranking. Keep DeepSeek's established
// flash/pro and none/high defaults; generic text adapters have no reasoning
// parameter. This function does not select credentials, authorize spending,
// or grant repository access; those checks remain in the direct dispatcher.
func (r MeteredRouteRequest) Resolve() (Route, error) {
	if !r.AllowMetered || r.AccountID == "" || !validText(r.AccountID, 128) ||
		!validText(r.RequestedAccount, 128) || len(r.Text) > 128<<10 || len(r.Models) > 1000 {
		return Route{}, ErrInvalid
	}
	if r.RequestedAccount != "" && r.RequestedAccount != r.AccountID {
		return Route{}, ErrNoRoute
	}
	models := make([]Model, 0, len(r.Models))
	for _, candidate := range r.Models {
		if r.RequireRepositoryTools && (!r.DeepSeek || !candidate.RepositoryTools) {
			continue
		}
		m := candidate.Model
		// Generic compatible endpoints only implement text completion.
		// Even misconfigured/stale metadata must not create an effort route.
		if !r.DeepSeek {
			m.Efforts = nil
		} else {
			m.Efforts = nil
			for _, effort := range candidate.Efforts {
				switch effort {
				case "none", "low", "high", "max":
					m.Efforts = append(m.Efforts, effort)
				}
			}
		}
		models = append(models, m)
	}
	eligible, err := eligibleModels(models, r.ModelLock, r.EffortLock, false)
	if err != nil {
		return Route{}, err
	}
	// Attached handoff context is evidence, not the user's current task.
	task, _, _ := strings.Cut(r.Text, "\n\n[AO continuity context v1]\n")
	complexity := "standard"
	if meteredComplex.MatchString(task) {
		complexity = "complex"
	}
	preferred := "deepseek-flash"
	if complexity == "complex" {
		preferred = "deepseek-v4-pro"
	}
	// Filter effort support before ranking, including dynamic defaults.
	// Never invent a supported effort or fall through to a different
	// account/model lock when the chosen catalog cannot satisfy it.
	effortFor := func(m Model) (string, bool) {
		if r.EffortLock != "" {
			return r.EffortLock, true
		}
		if len(m.Efforts) == 0 {
			return "", true
		}
		if complexity == "complex" && slices.Contains(m.Efforts, "high") {
			return "high", true
		}
		return "none", slices.Contains(m.Efforts, "none")
	}
	eligible = slices.DeleteFunc(eligible, func(m Model) bool {
		_, ok := effortFor(m)
		return !ok
	})
	model := first(eligible, func(Model) bool { return true })
	if r.DeepSeek && r.ModelLock == "" {
		model = firstOf(first(eligible, func(m Model) bool { return m.ID == preferred }), model)
	}
	if model == nil {
		return Route{}, ErrNoRoute
	}
	effort, _ := effortFor(*model)
	return Route{Model: model.ID, Effort: effort, Complexity: complexity}, nil
}

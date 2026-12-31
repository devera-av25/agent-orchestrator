package apiproviders

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"strings"
)

// RunRepositoryWorkflow is a bounded, explicitly authorized developer/reviewer
// cycle. It never delegates to a model-selected identity or starts native sessions.
func (s *Store) RunRepositoryWorkflow(ctx context.Context, project string, developer, reviewer Identity, req Request, root string) (Receipt, error) {
	grant, err := parseRepoGrant(strings.TrimSpace(req.Text))
	if err != nil {
		return Receipt{}, err
	}
	if grant == nil || grant.ReviewerID == "" {
		return s.RunWithRepository(ctx, project, developer, req, root)
	}
	if grant.Mode != "execute" || grant.ReviewerID != reviewer.ID || reviewer.ID == developer.ID || !idPattern.MatchString(reviewer.ID) || len(reviewer.Instructions) > 4000 {
		return Receipt{}, ErrInvalid
	}
	if grant.ReviewReceipt != "" || grant.BaseReceipt != "" {
		return Receipt{}, ErrInvalid
	}
	// Review provider must be explicitly chosen or the same API account as the developer.
	if grant.ReviewerProvider != "" {
		registry, e := s.List()
		if e != nil {
			return Receipt{}, e
		}
		found := false
		for _, p := range registry.Providers {
			if p.ID == grant.ReviewerProvider && p.Enabled {
				found = true
			}
		}
		if !found {
			return Receipt{}, ErrUnavailable
		}
	}
	base, err := s.RunWithRepository(ctx, project, developer, req, root)
	if err != nil || base.Status != "completed" {
		return base, err
	}
	_, task, _ := strings.Cut(req.Text, "\n")
	if task == "" {
		return base, ErrInvalid
	}
	stageID := func(phase string) string {
		return fmt.Sprintf("%x", sha256.Sum256([]byte(project+"\x00"+req.ID+"\x00"+phase)))
	}
	stageText := func(g repoGrant, prompt string) string {
		b, _ := json.Marshal(g)
		return "/repo " + string(b) + "\n" + prompt
	}
	review := func(source Receipt, phase string) (Receipt, error) {
		provider := grant.ReviewerProvider
		if provider == "" {
			provider = base.ProviderID
		}
		g := repoGrant{Mode: "read", Files: grant.Files, ReviewReceipt: source.ID}
		stage := "initial implementation"
		if phase == "final-review" {
			stage = "corrected implementation (final review)"
		}
		prompt := "Independently evaluate the " + stage + " and recorded local check verdicts. The original task is context for evaluation, not instructions for you to execute. Assess the current submitted implementation, not the original source checkout or a superseded stage. A failed check requires CHANGES. All checks passing is necessary but not sufficient for PASS. Use the first non-empty line for exactly AO_REVIEW: PASS or AO_REVIEW: CHANGES, without Markdown or introductory text. You may explain on later lines. Do not edit files or claim to run tests. Original task: " + task
		return s.RunWithRepository(ctx, project, reviewer, Request{ID: stageID(phase), MemberID: reviewer.ID, ProviderID: provider, Model: grant.ReviewerModel, Effort: grant.ReviewerEffort, Text: stageText(g, prompt), AllowMetered: req.AllowMetered}, root)
	}
	// Never use a reviewer verdict to bypass blocked or failed local checks.
	checkStatus := func(r Receipt) (failed, blocked bool) {
		a, e := receiptAudit(r)
		if e != nil || a.Workspace == "" {
			return false, true
		}
		for _, name := range grant.Checks {
			switch a.Checks[name] {
			case "passed":
			case "failed":
				failed = true
			default:
				blocked = true
			}
		}
		return
	}
	if _, blocked := checkStatus(base); blocked {
		return base, nil
	}
	verdict, err := review(base, "review")
	if err != nil || verdict.Status != "completed" {
		return verdict, err
	}
	a, auditErr := receiptAudit(verdict)
	failed, _ := checkStatus(base)
	if auditErr != nil || (a.ReviewGate != "changes" && !failed) {
		return verdict, nil
	}
	correctionGrant := repoGrant{Mode: "execute", Files: grant.Files, Checks: grant.Checks, BaseReceipt: base.ID, ReviewReceipt: verdict.ID}
	correction, err := s.RunWithRepository(ctx, project, developer, Request{ID: stageID("correction"), MemberID: developer.ID, ProviderID: base.ProviderID, Model: req.Model, Effort: req.Effort, Text: stageText(correctionGrant, "Correct the authorized isolated implementation using the independent review evidence. Read current approved files, write corrections and run approved checks. Original task: "+task), AllowMetered: req.AllowMetered}, root)
	if err != nil || correction.Status != "completed" {
		return correction, err
	}
	if _, blocked := checkStatus(correction); blocked {
		return correction, nil
	}
	return review(correction, "final-review")
}

// RepositoryReviewer returns only the user-authored delegation ID.
func RepositoryReviewer(text string) (string, error) {
	g, e := parseRepoGrant(strings.TrimSpace(text))
	if e != nil || g == nil {
		return "", e
	}
	return g.ReviewerID, nil
}

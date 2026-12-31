// Package executionpolicy owns the fork's local team execution preferences.
// Native provider credentials and live model catalogs remain native-owned.
package executionpolicy

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

var (
	ErrInvalid  = errors.New("invalid execution policy")
	ErrConflict = errors.New("execution policy changed; reload before saving")
	mu          sync.Mutex
)

type ModelLock struct {
	Provider string `json:"provider"`
	ID       string `json:"id"`
}

// Omitted means inherit; an explicitly empty value means dynamic.
// This wire encoding preserves the renderer's undefined/null distinction.
type Policy struct {
	Provider *string    `json:"provider,omitempty"`
	Model    *ModelLock `json:"model,omitempty"`
	Effort   *string    `json:"effort,omitempty"`
}
type Layers struct {
	Workforce Policy `json:"workforce"`
	Member    Policy `json:"member"`
	Project   Policy `json:"project"`
}
type Edit struct {
	Scope    string `json:"scope"`
	Policy   Policy `json:"policy"`
	Revision string `json:"revision"`
}
type MigrationPresence struct {
	Workforce bool `json:"workforce"`
	Member    bool `json:"member"`
	Project   bool `json:"project"`
}
type Request struct {
	ProjectID     string            `json:"projectId"`
	MemberID      string            `json:"memberId"`
	Legacy        Layers            `json:"legacy"`
	LegacyPresent MigrationPresence `json:"legacyPresent"`
	Message       Policy            `json:"message"`
	Edit          *Edit             `json:"edit,omitempty"`
}
type Response struct {
	Revision  string `json:"revision"`
	Layers    Layers `json:"layers"`
	Effective Policy `json:"effective"`
	Conflict  bool   `json:"conflict"`
}

func providerValid(p string) bool {
	return p == "codex" || p == "claude" || p == "agy"
}
func validText(v string, max int) bool {
	return len(v) <= max && strings.TrimSpace(v) == v && !strings.ContainsAny(v, "\x00\r\n")
}
func (p Policy) Validate() error {
	if p.Provider != nil && *p.Provider != "" && !providerValid(*p.Provider) {
		return ErrInvalid
	}
	if p.Model != nil && !(p.Model.Provider == "" && p.Model.ID == "") &&
		(!providerValid(p.Model.Provider) || p.Model.ID == "" || p.Model.ID == "default" || !validText(p.Model.ID, 512)) {
		return ErrInvalid
	}
	if p.Effort != nil && !validText(*p.Effort, 128) {
		return ErrInvalid
	}
	return nil
}
func Merge(layers ...Policy) Policy {
	var p Policy
	for _, layer := range layers {
		if layer.Provider != nil {
			p.Provider = layer.Provider
			if *layer.Provider == "" {
				p.Provider = nil
			}
		}
		if layer.Model != nil {
			p.Model = layer.Model
			if layer.Model.ID == "" {
				p.Model = nil
			}
		}
		if layer.Effort != nil {
			p.Effort = layer.Effort
			if *layer.Effort == "" {
				p.Effort = nil
			}
		}
	}
	return p
}
func conflicting(p Policy) bool {
	return p.Provider != nil && p.Model != nil && *p.Provider != p.Model.Provider
}
func scope(project, member string) string {
	b, _ := json.Marshal([2]string{project, member})
	return string(b)
}
func revision(policies any) string {
	b, _ := json.Marshal(policies)
	return fmt.Sprintf("%x", sha256.Sum256(b))
}

// Resolve lazily imports each legacy scope once. Even empty scopes are recorded
// so resetting a lock cannot resurrect it from a stale renderer after restart.
func Resolve(dir string, req Request) (Response, error) {
	if !filepath.IsAbs(dir) || !validText(req.ProjectID, 512) || !validText(req.MemberID, 512) || (req.ProjectID != "" && req.MemberID == "") {
		return Response{}, ErrInvalid
	}
	for _, p := range []Policy{req.Legacy.Workforce, req.Legacy.Member, req.Legacy.Project, req.Message} {
		if err := p.Validate(); err != nil {
			return Response{}, err
		}
	}
	if req.Edit != nil {
		if err := req.Edit.Policy.Validate(); err != nil {
			return Response{}, err
		}
	}
	mu.Lock()
	defer mu.Unlock()
	file := filepath.Join(dir, "team-execution-policy.json")
	policies := map[string]Policy{}
	info, statErr := os.Stat(file)
	if statErr == nil && (info.Mode().Perm()&0077 != 0 || !info.Mode().IsRegular() || info.Size() > 4<<20) {
		return Response{}, ErrInvalid
	}
	if statErr != nil && !os.IsNotExist(statErr) {
		return Response{}, statErr
	}
	raw, err := os.ReadFile(file)
	if err == nil {
		if err = json.Unmarshal(raw, &policies); err != nil || policies == nil {
			return Response{}, ErrInvalid
		}
		for _, p := range policies {
			if err = p.Validate(); err != nil {
				return Response{}, err
			}
		}
	} else if !os.IsNotExist(err) {
		return Response{}, err
	}
	before := revision(policies)
	importScope := func(k string, p Policy, present bool) {
		// A renderer without legacy storage must not claim an empty scope
		// before the original desktop has a chance to migrate its locks.
		if _, ok := policies[k]; !ok && (present || p.Provider != nil || p.Model != nil || p.Effort != nil) {
			policies[k] = p
		}
	}
	wk, mk, pk := scope("", ""), scope("", req.MemberID), scope(req.ProjectID, req.MemberID)
	importScope(wk, req.Legacy.Workforce, req.LegacyPresent.Workforce)
	if req.MemberID != "" {
		importScope(mk, req.Legacy.Member, req.LegacyPresent.Member)
	}
	if req.ProjectID != "" {
		importScope(pk, req.Legacy.Project, req.LegacyPresent.Project)
	}
	readLayers := func() Layers {
		layers := Layers{Workforce: policies[wk]}
		if req.MemberID != "" {
			layers.Member = policies[mk]
		}
		if req.ProjectID != "" {
			layers.Project = policies[pk]
		}
		return layers
	}
	if req.Edit != nil {
		// Guard changes to this scope and its inherited layers without
		// conflicting with unrelated projects being migrated.
		if req.Edit.Revision != revision(readLayers()) {
			return Response{}, ErrConflict
		}
		var k string
		switch req.Edit.Scope {
		case "workforce":
			k = wk
		case "member":
			if req.MemberID == "" {
				return Response{}, ErrInvalid
			}
			k = mk
		case "project":
			if req.ProjectID == "" {
				return Response{}, ErrInvalid
			}
			k = pk
		default:
			return Response{}, ErrInvalid
		}
		policies[k] = req.Edit.Policy
	}
	after := revision(policies)
	if after != before {
		if err = os.MkdirAll(dir, 0700); err != nil {
			return Response{}, err
		}
		f, e := os.CreateTemp(dir, ".team-execution-policy-*")
		if e != nil {
			return Response{}, e
		}
		defer os.Remove(f.Name())
		data, e := json.Marshal(policies)
		if e == nil && len(data) > 4<<20 {
			e = ErrInvalid
		}
		if e == nil {
			_, e = f.Write(data)
		}
		if e == nil {
			e = f.Sync()
		}
		if ce := f.Close(); e == nil {
			e = ce
		}
		if e == nil {
			e = os.Rename(f.Name(), file)
		}
		if e != nil {
			return Response{}, e
		}
	}
	layers := readLayers()
	effective := Merge(layers.Workforce, layers.Member, layers.Project, req.Message)
	return Response{Revision: revision(layers), Layers: layers, Effective: effective, Conflict: conflicting(effective)}, nil
}

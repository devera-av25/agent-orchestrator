package providerkeys

import (
	"context"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"runtime"

	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
)

const (
	directFilename     = "api-provider-credentials.json"
	maxCredentialBytes = 8 << 20
)

var directRef = regexp.MustCompile(`^[0-9a-f]{32}$`)

type DirectCredential struct {
	AccountID string `json:"accountId"`
	BaseURL   string `json:"baseUrl"`
	Protocol  string `json:"protocol"`
	Secret    string `json:"secret"`
}

func readCredentialJSON(dataDir, name string, out any) error {
	file := filepath.Join(dataDir, name)
	before, err := os.Lstat(file)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil || !before.Mode().IsRegular() {
		return errors.New("credential store unavailable")
	}
	f, err := os.Open(file)
	if err != nil {
		return errors.New("credential store unavailable")
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !os.SameFile(before, info) || info.Size() > maxCredentialBytes ||
		(runtime.GOOS != "windows" && info.Mode().Perm()&0077 != 0) {
		return errors.New("credential store unavailable")
	}
	data, err := io.ReadAll(io.LimitReader(f, maxCredentialBytes+1))
	if err != nil || len(data) > maxCredentialBytes || json.Unmarshal(data, out) != nil {
		return errors.New("credential store invalid")
	}
	return nil
}

func validDirectCredentials(keys map[string]DirectCredential) bool {
	if keys == nil {
		return false
	}
	for ref, key := range keys {
		if !directRef.MatchString(ref) || key.AccountID == "" || key.BaseURL == "" || key.Protocol == "" ||
			key.Secret == "" || len(key.Secret) > 4096 || !validValue(key.Secret) {
			return false
		}
	}
	return true
}

// LoadDirect is intentionally separate from Load: direct credentials never enter
// harness environment injection, probes or device publication.
func LoadDirect(dataDir string) (map[string]DirectCredential, error) {
	if !filepath.IsAbs(dataDir) {
		return nil, errors.New("credential store unavailable")
	}
	keys := map[string]DirectCredential{}
	if err := readCredentialJSON(dataDir, directFilename, &keys); err != nil || !validDirectCredentials(keys) {
		return nil, errors.New("direct credential store invalid")
	}
	return keys, nil
}

// ReplaceDirect is owned by the direct registry's serialized transaction.
func ReplaceDirect(ctx context.Context, dataDir string, keys map[string]DirectCredential) error {
	if !filepath.IsAbs(dataDir) || !validDirectCredentials(keys) {
		return errors.New("direct credential store invalid")
	}
	if _, err := LoadDirect(dataDir); err != nil {
		return err
	}
	data, err := json.Marshal(keys)
	if err != nil || len(data) > maxCredentialBytes {
		return errors.New("direct credential store invalid")
	}
	if err := writeJSON(ctx, dataDir, directFilename, keys); err != nil {
		return errors.New("direct credential store unavailable")
	}
	if runtime.GOOS != "windows" {
		d, err := os.Open(dataDir)
		if err != nil {
			return errors.New("direct credential store unavailable")
		}
		defer d.Close()
		if err := d.Sync(); err != nil {
			return errors.New("direct credential store unavailable")
		}
	}
	return nil
}

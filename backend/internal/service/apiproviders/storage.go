package apiproviders

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"io"
	"maps"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/providerkeys"
)

const registryVersion = 2

type diskProvider struct {
	Provider
	CredentialRef string `json:"credentialRef,omitempty"`
	LegacyKey     string `json:"apiKey,omitempty"`
}

type diskState struct {
	Version   int            `json:"version"`
	Providers []diskProvider `json:"providers"`
	Receipts  []Receipt      `json:"receipts"`
}

func (s *Store) path() string { return filepath.Join(s.dir, "api-providers.json") }

func (s *Store) readDisk() (diskState, bool, error) {
	var st diskState
	decoded := &st
	if !filepath.IsAbs(s.dir) {
		return st, false, ErrUnavailable
	}
	before, err := os.Lstat(s.path())
	if os.IsNotExist(err) {
		return st, false, nil
	}
	if err != nil || !before.Mode().IsRegular() {
		return st, false, ErrUnavailable
	}
	f, err := os.Open(s.path())
	if err != nil {
		return st, false, ErrUnavailable
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !os.SameFile(before, info) || info.Size() > maxState ||
		(runtime.GOOS != "windows" && info.Mode().Perm()&0077 != 0) {
		return st, false, ErrUnavailable
	}
	data, err := io.ReadAll(io.LimitReader(f, maxState+1))
	if err != nil || len(data) > maxState || json.Unmarshal(data, &decoded) != nil || decoded == nil ||
		(st.Version != 0 && st.Version != registryVersion) {
		return diskState{}, false, ErrUnavailable
	}
	if len(st.Providers) > 32 || len(st.Receipts) > 1500 ||
		(st.Version == registryVersion && (st.Providers == nil || st.Receipts == nil)) {
		return diskState{}, false, ErrUnavailable
	}
	seenReceipts := make(map[[2]string]bool)
	for _, r := range st.Receipts {
		key := [2]string{r.ProjectID, r.ID}
		if seenReceipts[key] {
			return diskState{}, false, ErrUnavailable
		}
		seenReceipts[key] = true
	}
	return st, true, nil
}

func directCredential(p storedProvider) providerkeys.DirectCredential {
	return providerkeys.DirectCredential{AccountID: p.ID, BaseURL: p.BaseURL, Protocol: p.Protocol, Secret: p.APIKey}
}

func (s *Store) read() (state, error) {
	disk, exists, err := s.readDisk()
	if err != nil || !exists {
		return state{}, err
	}
	keys, err := providerkeys.LoadDirect(s.dir)
	if err != nil {
		return state{}, ErrUnavailable
	}
	st := state{Version: registryVersion, Receipts: disk.Receipts}
	active := make(map[string]providerkeys.DirectCredential)
	ids := make(map[string]bool)
	for _, item := range disk.Providers {
		p := storedProvider{Provider: item.Provider, CredentialRef: item.CredentialRef}
		// An endpoint is part of the credential's identity; never reinterpret a
		// legacy endpoint or a reference to a different account.
		validated := p.Provider
		if validate(&validated) != nil || validated.BaseURL != p.BaseURL || validated.Protocol != p.Protocol ||
			ids[p.ID] {
			return state{}, ErrUnavailable
		}
		ids[p.ID] = true
		if disk.Version == 0 {
			if item.CredentialRef != "" || len(item.LegacyKey) > 4096 ||
				strings.ContainsAny(item.LegacyKey, "\r\n\x00") || (p.Enabled && item.LegacyKey == "") {
				return state{}, ErrUnavailable
			}
			if p.Enabled {
				p.APIKey = item.LegacyKey
			}
		} else {
			if item.LegacyKey != "" || (!p.Enabled && p.CredentialRef != "") || (p.Enabled && p.CredentialRef == "") {
				return state{}, ErrUnavailable
			}
			if p.CredentialRef != "" {
				key, ok := keys[p.CredentialRef]
				p.APIKey = key.Secret
				if !ok || key != directCredential(p) {
					return state{}, ErrUnavailable
				}
				active[p.CredentialRef] = key
			}
		}
		st.Providers = append(st.Providers, p)
	}
	if disk.Version == 0 {
		if err := s.write(st); err != nil {
			return state{}, err
		}
		// Reload committed references rather than issuing another credential.
		return s.read()
	}
	if !maps.Equal(keys, active) {
		if err := providerkeys.ReplaceDirect(context.Background(), s.dir, active); err != nil {
			return state{}, ErrUnavailable
		}
	}
	return st, nil
}

func (s *Store) write(st state) error {
	keys, err := providerkeys.LoadDirect(s.dir)
	if err != nil {
		return ErrUnavailable
	}
	active := make(map[string]providerkeys.DirectCredential)
	st.Version = registryVersion
	if st.Providers == nil {
		st.Providers = []storedProvider{}
	}
	if st.Receipts == nil {
		st.Receipts = []Receipt{}
	}
	for i, p := range st.Providers {
		if p.APIKey == "" {
			if p.Enabled || p.CredentialRef != "" {
				return ErrUnavailable
			}
			continue
		}
		if !p.Enabled {
			return ErrUnavailable
		}
		key := directCredential(p)
		if p.CredentialRef == "" {
			var ref [16]byte
			if _, err := rand.Read(ref[:]); err != nil {
				return ErrUnavailable
			}
			p.CredentialRef = hex.EncodeToString(ref[:])
			if _, exists := keys[p.CredentialRef]; exists {
				return ErrUnavailable
			}
		} else if keys[p.CredentialRef] != key {
			return ErrUnavailable
		}
		st.Providers[i].CredentialRef = p.CredentialRef
		active[p.CredentialRef] = key
	}
	// Stage new credentials without removing old ones. The atomic registry
	// replacement commits the references; an interrupted operation never
	// changes which credential the committed account can use.
	staged := maps.Clone(keys)
	maps.Copy(staged, active)
	if !maps.Equal(keys, staged) {
		if err := providerkeys.ReplaceDirect(context.Background(), s.dir, staged); err != nil {
			return ErrUnavailable
		}
	}
	if err := s.writeRegistry(st); err != nil {
		return err
	}
	if !maps.Equal(staged, active) {
		if err := providerkeys.ReplaceDirect(context.Background(), s.dir, active); err != nil {
			return ErrUnavailable
		}
	}
	return nil
}

func (s *Store) writeRegistry(st state) error {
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
		info, statErr := f.Stat()
		if statErr != nil || info.Size() > maxState {
			err = ErrUnavailable
		}
	}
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
	if runtime.GOOS == "windows" {
		return nil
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

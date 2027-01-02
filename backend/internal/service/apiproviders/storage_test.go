package apiproviders

import (
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/aoagents/agent-orchestrator/backend/internal/providerkeys"
)

const legacySecret = "fixture-legacy-secret-123"
const otherSecret = "fixture-second-account-456"

func legacyFixture(t *testing.T, s *Store) []byte {
	t.Helper()
	legacy := diskState{
		Providers: []diskProvider{
			{Provider: Provider{ID: "DEEPSEEK_API_KEY", Name: "Account one", BaseURL: DeepSeekURL, Protocol: OpenAIChat, Enabled: true,
				Models: []Model{{ID: "deepseek-flash", Efforts: []string{"none"}}}}, LegacyKey: legacySecret},
			{Provider: Provider{ID: "second", Name: "Account two", BaseURL: DeepSeekURL, Protocol: OpenAIChat, Enabled: true,
				Models: []Model{{ID: "deepseek-flash", Efforts: []string{"none"}}}}, LegacyKey: otherSecret},
			{Provider: Provider{ID: "disabled", Name: "Disabled", BaseURL: DeepSeekURL, Protocol: OpenAIChat}},
		},
		Receipts: []Receipt{{ID: "completed", ProjectID: "p", Status: "completed", Response: "previous reply"},
			{ID: "pending", ProjectID: "p", Status: "pending", ReservedMicros: 42}},
	}
	raw, err := json.Marshal(legacy)
	if err != nil || os.WriteFile(s.path(), raw, 0600) != nil {
		t.Fatal("could not create legacy fixture")
	}
	return raw
}

func assertRegistryHasNoSecrets(t *testing.T, s *Store, secrets ...string) {
	t.Helper()
	raw, err := os.ReadFile(s.path())
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), `"apiKey"`) {
		t.Fatal("legacy key field remains in registry")
	}
	for _, secret := range secrets {
		if strings.Contains(string(raw), secret) {
			t.Fatal("registry contains a credential")
		}
	}
}

func TestCredentialMigrationRestartRotationDisableAndNativeIsolation(t *testing.T) {
	ctx := t.Context()
	s := New(t.TempDir())
	legacyFixture(t, s)
	const native = "fixture-native-only"
	if err := providerkeys.Save(ctx, s.dir, "DEEPSEEK_API_KEY", native); err != nil {
		t.Fatal(err)
	}
	nativePath := filepath.Join(s.dir, "provider-api-keys.json")
	before, err := os.ReadFile(nativePath)
	if err != nil {
		t.Fatal(err)
	}
	reg, err := s.List()
	if err != nil || len(reg.Providers) != 3 {
		t.Fatalf("migration failed: %v", err)
	}
	pub, err := json.Marshal(reg)
	if err != nil || strings.Contains(string(pub), legacySecret) || strings.Contains(string(pub), otherSecret) || strings.Contains(string(pub), "credentialRef") {
		t.Fatal("public registry disclosed private data")
	}
	assertRegistryHasNoSecrets(t, s, legacySecret, otherSecret)
	keys, err := providerkeys.LoadDirect(s.dir)
	if err != nil || len(keys) != 2 {
		t.Fatal("incorrect credential count after migration", err)
	}
	for _, path := range []string{s.path(), filepath.Join(s.dir, "api-provider-credentials.json")} {
		info, err := os.Stat(path)
		if err != nil || (runtime.GOOS != "windows" && info.Mode().Perm() != 0600) {
			t.Fatal("unsafe migrated file", err)
		}
	}
	s = New(s.dir)
	history, err := s.History("p")
	if err != nil || len(history.Receipts) != 2 || history.Receipts[1].ReservedMicros != 42 {
		t.Fatal("receipt history and pending reservation not preserved", err)
	}
	st, err := s.read()
	if err != nil || st.Providers[0].APIKey != legacySecret || st.Providers[1].APIKey != otherSecret {
		t.Fatal("references not resolved after restart")
	}
	oldRef := st.Providers[0].CredentialRef
	const rotated = "fixture-rotated-secret-789"
	s.client.Transport = transportFunc(func(r *http.Request) (*http.Response, error) {
		want := rotated
		if r.Method != http.MethodGet {
			t.Fatal("rotation unexpectedly attempted an inference")
		}
		if r.Header.Get("Authorization") != "Bearer "+want || r.URL.String() != DeepSeekURL+"/models" {
			t.Fatal("incorrect rotation endpoint or credential")
		}
		return mockResponse(`{"data":[{"id":"deepseek-flash"}]}`), nil
	})
	if _, err := s.Save(ctx, SaveRequest{Provider: reg.Providers[0], APIKey: rotated}); err != nil {
		t.Fatal(err)
	}
	st, err = New(s.dir).read()
	if err != nil || st.Providers[0].CredentialRef == oldRef || st.Providers[0].APIKey != rotated || st.Providers[1].APIKey != otherSecret {
		t.Fatal("rotation did not preserve independent account")
	}
	keys, err = providerkeys.LoadDirect(s.dir)
	if err != nil || len(keys) != 2 || keys[oldRef].Secret != "" {
		t.Fatal("retired credential was retained")
	}
	assertRegistryHasNoSecrets(t, s, legacySecret, otherSecret, rotated)
	if _, err := s.Disable("DEEPSEEK_API_KEY"); err != nil {
		t.Fatal(err)
	}
	keys, err = providerkeys.LoadDirect(s.dir)
	if err != nil || len(keys) != 1 {
		t.Fatal("disabled credential not removed")
	}
	st, err = New(s.dir).read()
	if err != nil || st.Providers[0].Enabled || st.Providers[0].APIKey != "" || st.Providers[0].CredentialRef != "" || st.Providers[1].APIKey != otherSecret || len(st.Receipts) != 2 {
		t.Fatal("disable affected unrelated credentials or receipts")
	}
	calls := 0
	s.client.Transport = transportFunc(func(*http.Request) (*http.Response, error) {
		calls++
		return nil, errors.New("unexpected request")
	})
	_, err = s.Run(ctx, "p", Identity{ID: "m", Name: "Member"}, Request{ID: "new", MemberID: "m", ProviderID: "DEEPSEEK_API_KEY", Text: "hello", AllowMetered: true})
	if !errors.Is(err, ErrUnavailable) || calls != 0 {
		t.Fatal("disabled direct account fell back to another account")
	}
	inject, _, err := providerkeys.ForSession(s.dir, "")
	after, readErr := os.ReadFile(nativePath)
	if err != nil || readErr != nil || string(before) != string(after) || len(inject) != 1 || inject["DEEPSEEK_API_KEY"] != native {
		t.Fatal("direct provider changes modified native storage or environment projection")
	}
}

func TestCredentialInterruptedMigrationAndSnapshotRollback(t *testing.T) {
	s := New(t.TempDir())
	backup := legacyFixture(t, s)
	staged := map[string]providerkeys.DirectCredential{
		strings.Repeat("a", 32): {AccountID: "second", BaseURL: DeepSeekURL, Protocol: OpenAIChat, Secret: "fixture-uncommitted-key"},
	}
	if err := providerkeys.ReplaceDirect(t.Context(), s.dir, staged); err != nil {
		t.Fatal(err)
	}
	// A crash before registry rename leaves the legacy file authoritative.
	st, err := New(s.dir).read()
	if err != nil || st.Providers[1].APIKey != otherSecret || len(st.Receipts) != 2 {
		t.Fatal("interrupted migration changed the committed account")
	}
	keys, err := providerkeys.LoadDirect(s.dir)
	if err != nil || len(keys) != 2 || keys[strings.Repeat("a", 32)].Secret != "" {
		t.Fatal("orphan key was not cleaned")
	}
	// A crash after registry rename but before pruning leaves only the new
	// references eligible. Reopening prunes the unused staged key.
	for ref, key := range staged {
		keys[ref] = key
	}
	if err := providerkeys.ReplaceDirect(t.Context(), s.dir, keys); err != nil {
		t.Fatal(err)
	}
	if _, err := New(s.dir).List(); err != nil {
		t.Fatal(err)
	}
	keys, err = providerkeys.LoadDirect(s.dir)
	if err != nil || len(keys) != 2 {
		t.Fatal("post-commit orphan was not cleaned")
	}
	// Simulate restoring the original stopped-profile snapshot, before any
	// new usage. This verifies the old schema can still decode the exact
	// saved accounts and receipts without using the new credential store.
	if err := os.WriteFile(s.path(), backup, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(s.dir, "api-provider-credentials.json")); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(s.path())
	var restored diskState
	if err != nil || string(raw) != string(backup) || json.Unmarshal(raw, &restored) != nil ||
		restored.Version != 0 || restored.Providers[0].LegacyKey != legacySecret || len(restored.Receipts) != 2 {
		t.Fatal("legacy snapshot was not restored")
	}
}

func TestCredentialMigrationFailsClosedOnBlockedStore(t *testing.T) {
	s := New(t.TempDir())
	original := legacyFixture(t, s)
	if err := os.Mkdir(filepath.Join(s.dir, "api-provider-credentials.json"), 0700); err != nil {
		t.Fatal(err)
	}
	if _, err := s.List(); !errors.Is(err, ErrUnavailable) {
		t.Fatal("migration succeeded with blocked credential store")
	}
	raw, err := os.ReadFile(s.path())
	if err != nil || string(raw) != string(original) {
		t.Fatal("failed migration changed legacy registry")
	}
}

func TestCredentialReferenceFailuresNeverDispatch(t *testing.T) {
	for _, tc := range []string{"missing", "mismatch", "wrong-endpoint", "corrupt", "symlink", "public-mode"} {
		t.Run(tc, func(t *testing.T) {
			if runtime.GOOS == "windows" && (tc == "public-mode" || tc == "symlink") {
				t.Skip("requires POSIX permissions")
			}
			s := New(t.TempDir())
			legacyFixture(t, s)
			if _, err := s.List(); err != nil {
				t.Fatal(err)
			}
			file := filepath.Join(s.dir, "api-provider-credentials.json")
			raw, err := os.ReadFile(file)
			if err != nil {
				t.Fatal(err)
			}
			switch tc {
			case "missing":
				err = os.Remove(file)
			case "mismatch", "wrong-endpoint":
				keys, loadErr := providerkeys.LoadDirect(s.dir)
				if loadErr != nil {
					t.Fatal(loadErr)
				}
				for ref, key := range keys {
					if tc == "mismatch" {
						key.AccountID = "wrong-account"
					} else {
						key.BaseURL = "https://unapproved.example.invalid"
					}
					keys[ref] = key
				}
				err = providerkeys.ReplaceDirect(t.Context(), s.dir, keys)
			case "corrupt":
				err = os.WriteFile(file, []byte("not-json"), 0600)
			case "symlink":
				err = os.Rename(file, file+".old")
				if err == nil {
					err = os.Symlink(file+".old", file)
				}
			case "public-mode":
				err = os.Chmod(file, 0644)
			}
			if err != nil {
				t.Fatal(err)
			}
			calls := 0
			s.client.Transport = transportFunc(func(*http.Request) (*http.Response, error) {
				calls++
				return nil, errors.New("unexpected request")
			})
			_, err = s.Run(t.Context(), "p", Identity{ID: "m", Name: "Member"}, Request{ID: "new", MemberID: "m", Text: "hello", AllowMetered: true})
			if !errors.Is(err, ErrUnavailable) || calls != 0 {
				t.Fatal("invalid credential store enabled dispatch")
			}
			assertRegistryHasNoSecrets(t, s, legacySecret, otherSecret)
			if tc == "symlink" {
				got, err := os.ReadFile(file + ".old")
				if err != nil || string(got) != string(raw) {
					t.Fatal("symlink target modified")
				}
			}
		})
	}
}

func TestCredentialRotationRegistryCommitFailurePreservesOldReference(t *testing.T) {
	s := New(t.TempDir())
	legacyFixture(t, s)
	st, err := s.read()
	if err != nil {
		t.Fatal(err)
	}
	ref := st.Providers[0].CredentialRef
	st.Providers[0].CredentialRef = ""
	st.Providers[0].APIKey = "fixture-uncommitted-rotation"
	// Force the registry rename to fail after the new secret is staged.
	if err := os.Rename(s.path(), s.path()+".fixture"); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(s.path(), 0700); err != nil {
		t.Fatal(err)
	}
	if err := s.write(st); !errors.Is(err, ErrUnavailable) {
		t.Fatal("registry commit should have failed")
	}
	if err := os.Remove(s.path()); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(s.path()+".fixture", s.path()); err != nil {
		t.Fatal(err)
	}
	restarted, err := New(s.dir).read()
	if err != nil || restarted.Providers[0].CredentialRef != ref || restarted.Providers[0].APIKey != legacySecret {
		t.Fatal("failed rotation changed committed credential")
	}
	keys, err := providerkeys.LoadDirect(s.dir)
	if err != nil || len(keys) != 2 {
		t.Fatal("failed rotation left staged credentials active")
	}
}

package sessionmanager

import "testing"

func TestClaudeTeamEnvSafe(t *testing.T) {
	empty := func(string) string { return "" }
	if !claudeTeamEnvSafe(map[string]string{"PATH": "/bin"}, empty) {
		t.Fatal("ordinary env refused")
	}
	for _, key := range []string{"ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_USE_BEDROCK", "ANTHROPIC_AUTH_TOKEN"} {
		if claudeTeamEnvSafe(map[string]string{key: "set"}, empty) {
			t.Fatalf("accepted %s", key)
		}
		if claudeTeamEnvSafe(nil, func(k string) string {
			if k == key {
				return "set"
			}
			return ""
		}) {
			t.Fatalf("accepted inherited %s", key)
		}
	}
}

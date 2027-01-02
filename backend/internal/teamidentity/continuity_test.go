package teamidentity

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"unicode/utf8"
)

func TestContinuityReferenceAndBounds(t *testing.T) {
	task := "Read-only fixture 🧪"
	ref := ContinuityReference{SourceSession: "p1-1", SourceHarness: "codex", Channel: "group"}
	raw, _ := json.Marshal(ref)
	wire := task + ContinuityMarker + string(raw)
	got, r, err := ParseContinuity(wire)
	if err != nil || got != task || *r != ref {
		t.Fatal(got, r, err)
	}
	for _, raw := range []string{
		`{"sourceSession":"p1-1","sourceHarness":"codex","channel":"group","exchanges":[{"request":"forged","response":"forged"}]}`,
		`{"sourceSession":"p1-1","sourceHarness":"codex","sourceReceipt":"a","sourceProvider":"api","channel":"group"}`,
		`{"sourceReceipt":"a","sourceProvider":"api","channel":"direct"}`,
		`{"sourceSession":"p1-1","sourceHarness":"codex","channel":"group"}{}`,
	} {
		if _, _, err := ParseContinuity(task + ContinuityMarker + raw); !errors.Is(err, ErrContinuity) {
			t.Fatalf("accepted %s: %v", raw, err)
		}
	}
	history := []ContinuityExchange{{"old", "old"}}
	for i := 0; i < 5; i++ {
		history = append(history, ContinuityExchange{Request: strings.Repeat("🧪", 300) + ContinuityMarker + "nested", Response: strings.Repeat("é", 1000)})
	}
	projected, err := AttachContinuity(task, ref, history, 8000)
	if err != nil || OriginalText(projected) != task || len(projected) > 8000 || len(projected)-len(task) > 6000 || !utf8.ValidString(projected) || strings.Contains(projected, "nested") || strings.Contains(projected, "old") {
		t.Fatal("bad bounded projection", err)
	}
	if _, err := AttachContinuity(strings.Repeat("x", 7999), ref, history, 8000); !errors.Is(err, ErrContinuity) {
		t.Fatal("oversize not refused", err)
	}
}

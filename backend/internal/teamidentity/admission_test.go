package teamidentity

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestAdmissionScopeAndCancellation(t *testing.T) {
	ctx := t.Context()
	profile := t.TempDir()
	release, err := AcquireAdmission(ctx, profile, "project", "member")
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	wait, cancel := context.WithTimeout(ctx, 30*time.Millisecond)
	defer cancel()
	if unlock, err := AcquireAdmission(wait, profile, "project", "member"); !errors.Is(err, context.DeadlineExceeded) {
		if unlock != nil {
			unlock()
		}
		t.Fatal("same key not exclusive", err)
	}
	for _, key := range [][3]string{{profile, "project", "other"}, {profile, "other", "member"}, {t.TempDir(), "project", "member"}} {
		independent, stop := context.WithTimeout(ctx, time.Second)
		unlock, err := AcquireAdmission(independent, key[0], key[1], key[2])
		stop()
		if err != nil {
			t.Fatal("independent key blocked", err)
		}
		unlock()
	}
	release()
	release()
	unlock, err := AcquireAdmission(ctx, profile, "project", "member")
	if err != nil {
		t.Fatal(err)
	}
	unlock()
	admissionMu.Lock()
	defer admissionMu.Unlock()
	if len(admissions) != 0 {
		t.Fatal("admission entries leaked", len(admissions))
	}
}

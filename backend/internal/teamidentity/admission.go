package teamidentity

import (
	"context"
	"errors"
	"path/filepath"
	"sync"
)

var ErrTransportBusy = errors.New("This team member has work in progress on the other transport; wait for it to settle")
var ErrAdmissionUnavailable = errors.New("Team transport readiness could not be verified; no request was admitted")

type admissionKey struct {
	profile string
	project string
	member  string
}

type admissionEntry struct {
	token chan struct{}
	refs  int
}

var admissionMu sync.Mutex
var admissions = map[admissionKey]*admissionEntry{}

func AcquireAdmission(ctx context.Context, profile, project, member string) (func(), error) {
	if !filepath.IsAbs(profile) || project == "" || member == "" {
		return nil, ErrAdmissionUnavailable
	}
	key := admissionKey{filepath.Clean(profile), project, member}
	admissionMu.Lock()
	entry := admissions[key]
	if entry == nil {
		entry = &admissionEntry{token: make(chan struct{}, 1)}
		admissions[key] = entry
	}
	entry.refs++
	admissionMu.Unlock()
	unref := func() {
		admissionMu.Lock()
		entry.refs--
		if entry.refs == 0 {
			delete(admissions, key)
		}
		admissionMu.Unlock()
	}
	select {
	case <-ctx.Done():
		unref()
		return nil, ctx.Err()
	case entry.token <- struct{}{}:
		if err := ctx.Err(); err != nil {
			<-entry.token
			unref()
			return nil, err
		}
	}
	return sync.OnceFunc(func() { <-entry.token; unref() }), nil
}

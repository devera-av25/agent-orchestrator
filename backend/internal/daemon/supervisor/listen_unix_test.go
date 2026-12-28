//go:build !windows

package supervisor

import (
	"net"
	"os"
	"path/filepath"
	"testing"
)

// TestListen_basic verifies that Listen returns a listener whose address is
// <dir(runFilePath)>/supervise.sock, that the socket file exists on disk, and
// that a Dial to that address succeeds.
func TestListen_basic(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	runFile := filepath.Join(dir, "running.json")

	ln, addr, err := Listen(runFile)
	if err != nil {
		t.Fatalf("Listen: unexpected error: %v", err)
	}
	defer ln.Close()

	wantSock := filepath.Join(dir, "supervise.sock")
	if addr != wantSock {
		t.Errorf("addr = %q, want %q", addr, wantSock)
	}

	// Socket file must exist after Listen.
	if info, err := os.Stat(wantSock); err != nil {
		t.Errorf("socket file missing after Listen: %v", err)
	} else if info.Mode().Perm() != 0o600 {
		t.Errorf("socket permissions = %o, want 0600", info.Mode().Perm())
	}

	// Dialing the returned address must succeed.
	conn, err := net.Dial("unix", addr)
	if err != nil {
		t.Fatalf("Dial(%q): %v", addr, err)
	}
	conn.Close()
}

func TestListen_staleSocket(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	runFile := filepath.Join(dir, "running.json")
	sockPath := filepath.Join(dir, "supervise.sock")
	stale, err := net.ListenUnix("unix", &net.UnixAddr{Name: sockPath, Net: "unix"})
	if err != nil {
		t.Fatal(err)
	}
	stale.SetUnlinkOnClose(false)
	if err := stale.Close(); err != nil {
		t.Fatal(err)
	}
	ln, _, err := Listen(runFile)
	if err != nil {
		t.Fatal(err)
	}
	ln.Close()
}

func TestListenPreservesNonSocketPaths(t *testing.T) {
	for _, kind := range []string{"regular", "symlink"} {
		t.Run(kind, func(t *testing.T) {
			dir := t.TempDir()
			target := filepath.Join(dir, "sentinel")
			sockPath := filepath.Join(dir, "supervise.sock")
			if kind == "regular" {
				target = sockPath
			}
			if err := os.WriteFile(target, []byte("fixture"), 0o600); err != nil {
				t.Fatal(err)
			}
			if kind == "symlink" {
				if err := os.Symlink(target, sockPath); err != nil {
					t.Fatal(err)
				}
			}
			if ln, _, err := Listen(filepath.Join(dir, "running.json")); err == nil {
				ln.Close()
				t.Fatal("unrelated path replaced")
			}
			if got, err := os.ReadFile(sockPath); err != nil || string(got) != "fixture" {
				t.Fatalf("sentinel changed: %q %v", got, err)
			}
		})
	}
}

// TestListen_unlinkOnClose verifies that closing the listener removes the
// socket file from the filesystem (Go stdlib default for UnixListener).
func TestListen_unlinkOnClose(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	runFile := filepath.Join(dir, "running.json")
	sockPath := filepath.Join(dir, "supervise.sock")

	ln, _, err := Listen(runFile)
	if err != nil {
		t.Fatalf("Listen: %v", err)
	}
	ln.Close()

	if _, err := os.Stat(sockPath); !os.IsNotExist(err) {
		t.Errorf("socket file still present after Close (err=%v); expected not-exist", err)
	}
}

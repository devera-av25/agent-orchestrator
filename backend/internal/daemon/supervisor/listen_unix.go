//go:build !windows

package supervisor

import (
	"fmt"
	"net"
	"os"
	"path/filepath"
)

// Listen creates a Unix domain socket listener alongside the run-file.
// The socket path is a sibling of runFilePath: <dir(runFilePath)>/supervise.sock.
// Only a stale Unix socket is removed; never replace unrelated files.
// The returned net.Listener unlinks the socket on Close (Go stdlib default for UnixListener).
// Returns (listener, socketPath, error).
func Listen(runFilePath string) (net.Listener, string, error) {
	sockPath := filepath.Join(filepath.Dir(runFilePath), "supervise.sock")
	if info, err := os.Lstat(sockPath); err == nil {
		if info.Mode()&os.ModeSocket == 0 {
			return nil, "", fmt.Errorf("supervisor path is not a Unix socket: %s", sockPath)
		}
		if err := os.Remove(sockPath); err != nil {
			return nil, "", err
		}
	} else if !os.IsNotExist(err) {
		return nil, "", err
	}
	ln, err := net.Listen("unix", sockPath)
	if err != nil {
		return nil, "", err
	}
	if err := os.Chmod(sockPath, 0o600); err != nil {
		_ = ln.Close()
		return nil, "", err
	}
	return ln, sockPath, nil
}

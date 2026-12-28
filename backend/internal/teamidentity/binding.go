package teamidentity

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

func Key(id string) string {
	sum := sha256.Sum256([]byte(id))
	return hex.EncodeToString(sum[:])
}

func segments(project domain.ProjectID) []string {
	return []string{"local-memory", "projects", Key(string(project)), "assignments"}
}

func directory(root *os.Root, project domain.ProjectID, create bool) (string, error) {
	rel := ""
	for _, segment := range segments(project) {
		rel = filepath.Join(rel, segment)
		if create {
			if err := root.Mkdir(rel, 0o700); err != nil && !errors.Is(err, fs.ErrExist) {
				return "", err
			}
		}
		info, err := root.Lstat(rel)
		if err != nil {
			return "", err
		}
		if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
			return "", errors.New("invalid team identity directory")
		}
	}
	return rel, nil
}

func Bind(dataDir string, project domain.ProjectID, session domain.SessionID, createdAt time.Time, member string) error {
	if !filepath.IsAbs(dataDir) || project == "" || session == "" || !domain.ValidTeamMemberID(member) {
		return errors.New("invalid team identity binding")
	}
	root, err := os.OpenRoot(dataDir)
	if err != nil {
		return err
	}
	defer root.Close()
	dir, err := directory(root, project, true)
	if err != nil {
		return err
	}
	name := filepath.Join(dir, Key(string(session)+":"+strconv.FormatInt(createdAt.UnixMilli(), 10)))
	f, err := root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	_, writeErr := io.WriteString(f, member)
	syncErr := f.Sync()
	closeErr := f.Close()
	if err := errors.Join(writeErr, syncErr, closeErr); err != nil {
		_ = root.Remove(name)
		return err
	}
	return nil
}

func Read(dataDir string, project domain.ProjectID, session domain.SessionID, createdAt time.Time) (string, error) {
	if !filepath.IsAbs(dataDir) || project == "" || session == "" {
		return "", nil
	}
	root, err := os.OpenRoot(dataDir)
	if errors.Is(err, fs.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	defer root.Close()
	dir, err := directory(root, project, false)
	if errors.Is(err, fs.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	name := filepath.Join(dir, Key(string(session)+":"+strconv.FormatInt(createdAt.UnixMilli(), 10)))
	info, err := root.Lstat(name)
	if errors.Is(err, fs.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	if !info.Mode().IsRegular() || info.Size() != 36 {
		return "", errors.New("invalid team identity binding")
	}
	f, err := root.Open(name)
	if err != nil {
		return "", err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, 37))
	if err != nil {
		return "", err
	}
	if !domain.ValidTeamMemberID(string(data)) {
		return "", errors.New("invalid team identity binding")
	}
	return string(data), nil
}

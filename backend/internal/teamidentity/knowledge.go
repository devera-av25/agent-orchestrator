package teamidentity

import (
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

type KnowledgeNode struct {
	ID        string `json:"id"`
	Kind      string `json:"kind"`
	Label     string `json:"label"`
	Text      string `json:"text,omitempty"`
	Truncated bool   `json:"truncated,omitempty"`
}

type KnowledgeEdge struct {
	From     string `json:"from"`
	To       string `json:"to"`
	Relation string `json:"relation"`
}

type Knowledge struct {
	Nodes []KnowledgeNode `json:"nodes"`
	Edges []KnowledgeEdge `json:"edges"`
}

func ReadKnowledge(dataDir string, project domain.ProjectRecord, session domain.SessionRecord, memberID string) (Knowledge, error) {
	var result Knowledge
	member, ok := project.Config.TeamMember(memberID)
	if !ok || member.Archived || project.ID != string(session.ProjectID) || !filepath.IsAbs(dataDir) {
		return result, errors.New("active local team identity required")
	}
	root, err := os.OpenRoot(dataDir)
	if err != nil {
		return result, err
	}
	defer root.Close()
	result.Nodes = append(result.Nodes, KnowledgeNode{ID: "project", Kind: "project", Label: project.ID})
	for _, member := range project.Config.TeamMembers {
		if member.Archived {
			continue
		}
		result.Nodes = append(result.Nodes, KnowledgeNode{ID: member.ID, Kind: "agent", Label: member.Name, Text: member.Role})
		result.Edges = append(result.Edges, KnowledgeEdge{From: "project", To: member.ID, Relation: "has_member"})
	}
	result.Nodes = append(result.Nodes, KnowledgeNode{ID: "session", Kind: "session", Label: string(session.ID)})
	result.Edges = append(result.Edges, KnowledgeEdge{From: memberID, To: "session", Relation: "owns_conversation"})
	base := []string{"local-memory", "projects", Key(project.ID)}
	for _, note := range []struct {
		id, owner, label string
		parts            []string
	}{
		{"shared", "project", "Shared memory", []string{"shared"}},
		{"member", memberID, "My individual memory", []string{"members", Key(memberID)}},
		{"session-note", "session", "Current conversation memory", []string{"sessions", Key(string(session.ID))}},
	} {
		rel := append(append([]string{}, base...), note.parts...)
		data, truncated, err := readKnowledgeNote(root, rel)
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			return Knowledge{}, err
		}
		result.Nodes = append(result.Nodes, KnowledgeNode{ID: note.id, Kind: "memory", Label: note.label, Text: data, Truncated: truncated})
		result.Edges = append(result.Edges, KnowledgeEdge{From: note.owner, To: note.id, Relation: "has_memory"})
	}
	return result, nil
}

func readKnowledgeNote(root *os.Root, parts []string) (string, bool, error) {
	var rel string
	for _, part := range parts {
		rel = filepath.Join(rel, part)
		info, err := root.Lstat(rel)
		if err != nil {
			return "", false, err
		}
		if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
			return "", false, errors.New("invalid memory directory")
		}
	}
	rel = filepath.Join(rel, "MEMORY.md")
	info, err := root.Lstat(rel)
	if err != nil {
		return "", false, err
	}
	if !info.Mode().IsRegular() {
		return "", false, errors.New("invalid memory note")
	}
	f, err := root.Open(rel)
	if err != nil {
		return "", false, err
	}
	defer f.Close()
	const limit = 4096
	b, err := io.ReadAll(io.LimitReader(f, limit+1))
	if err != nil {
		return "", false, err
	}
	return strings.ToValidUTF8(string(b[:min(len(b), limit)]), ""), len(b) > limit, nil
}

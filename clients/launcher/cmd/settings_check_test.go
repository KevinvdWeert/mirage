package cmd

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestClaudeCheckNamesTheAccountInUse(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Header.Get("Authorization") {
		case "Bearer sk-ant-oat01-mine":
			w.Header().Set("anthropic-organization-id", "org-mine")
		case "Bearer sk-ant-oat01-work":
			w.Header().Set("anthropic-organization-id", "org-work")
		default:
			w.WriteHeader(http.StatusUnauthorized)
		}
	}))
	defer server.Close()
	home := t.TempDir()
	login := `{"oauthAccount":{"emailAddress":"me@example.com","organizationUuid":"org-mine"}}`
	if err := os.WriteFile(filepath.Join(home, ".claude.json"), []byte(login), 0o600); err != nil {
		t.Fatal(err)
	}
	for token, want := range map[string]string{
		"":                     "login",
		"sk-ant-oat01-mine":    "same",
		"sk-ant-oat01-work":    "other",
		"sk-ant-oat01-expired": "rejected",
	} {
		got := checkClaude(context.Background(), server.Client(), server.URL, map[string]string{"ANTHROPIC_OAUTH_TOKEN": token}, home)
		if got.State != want || got.Login != "me@example.com" {
			t.Errorf("%q: got %+v, want %s", token, got, want)
		}
	}
	env := map[string]string{"ANTHROPIC_OAUTH_TOKEN": "sk-ant-oat01-work"}
	if got := checkClaude(context.Background(), server.Client(), server.URL, env, t.TempDir()); got.State != "unknown" {
		t.Errorf("without a login: %+v", got)
	}
	server.Close()
	if got := checkClaude(context.Background(), server.Client(), server.URL, env, home); got.State != "unknown" {
		t.Errorf("without a connection: %+v", got)
	}
}

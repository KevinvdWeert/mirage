package cmd

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/KevinvdWeert/mirage/clients/launcher/internal/config"
)

const anthropicModelsURL = "https://api.anthropic.com/v1/models?limit=1"

// claudeCheck says which Claude account the agents use. A stored token does
// not carry a name, but every answer of Anthropic names its organization, so it
// can be compared with the Claude Code login on this computer.
type claudeCheck struct {
	// State is login, same, other, rejected or unknown.
	State string `json:"state"`
	// Login is the address of the Claude Code login on this computer.
	Login string `json:"login,omitempty"`
}

type claudeLogin struct {
	Email        string `json:"emailAddress"`
	Organization string `json:"organizationUuid"`
}

func readClaudeLogin(home string) claudeLogin {
	var stored struct {
		Account claudeLogin `json:"oauthAccount"`
	}
	data, err := os.ReadFile(filepath.Join(home, ".claude.json"))
	if err != nil || json.Unmarshal(data, &stored) != nil {
		return claudeLogin{}
	}
	return stored.Account
}

func checkClaude(ctx context.Context, client *http.Client, url string, env map[string]string, home string) claudeCheck {
	login := readClaudeLogin(home)
	check := claudeCheck{State: "unknown", Login: login.Email}
	token := strings.TrimSpace(env["ANTHROPIC_OAUTH_TOKEN"])
	if config.IsPlaceholder(token) {
		if login.Email != "" {
			check.State = "login"
		}
		return check
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return check
	}
	request.Header.Set("Authorization", "Bearer "+token)
	request.Header.Set("anthropic-version", "2023-06-01")
	request.Header.Set("anthropic-beta", "oauth-2025-04-20")
	response, err := client.Do(request)
	if err != nil {
		return check
	}
	defer response.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(response.Body, 1<<20))
	if response.StatusCode == http.StatusUnauthorized {
		check.State = "rejected"
		return check
	}
	organization := response.Header.Get("anthropic-organization-id")
	switch {
	case organization == "" || login.Organization == "":
	case organization == login.Organization:
		check.State = "same"
	default:
		check.State = "other"
	}
	return check
}

func runClaudeCheck(env map[string]string, home string) claudeCheck {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	client := &http.Client{
		// The token is meant for Anthropic only.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	return checkClaude(ctx, client, anthropicModelsURL, env, home)
}

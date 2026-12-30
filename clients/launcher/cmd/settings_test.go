package cmd

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/KevinvdWeert/mirage/clients/launcher/internal/config"
)

const testToken = "sk-ant-oat01-abcdefghijklmnop"

func settingsEnv() map[string]string {
	return map[string]string{
		"MIRAGE_AUTH_PRIORITY":  "anthropic_oauth",
		"MIRAGE_MODEL_PROFILE":  "eco",
		"ANTHROPIC_OAUTH_TOKEN": testToken,
		"OPENAI_API_KEY":        "your-openai" + config.PlaceholderSuffix,
	}
}

func TestSettingsCoverEveryOnboardingMethodInOrder(t *testing.T) {
	var ids []string
	for _, account := range settingsAccounts() {
		ids = append(ids, account.ID)
	}
	if !slices.Equal(ids, methodOrder) {
		t.Fatalf("accounts %v do not match methodOrder %v", ids, methodOrder)
	}
}

func TestSettingsNeverPrintSecretsAndIgnorePlaceholders(t *testing.T) {
	env := settingsEnv()
	env["LMSTUDIO_API_BASE"] = "http://localhost:1234/v1"
	out, err := json.Marshal(readSettings(env, t.TempDir()))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(out), testToken) || strings.Contains(string(out), "your-openai") {
		t.Fatal("a stored secret or placeholder was printed")
	}
	if !strings.Contains(string(out), "http://localhost:1234/v1") {
		t.Fatal("a value that is not secret should be shown")
	}
	view := readSettings(env, t.TempDir())
	first := view.Accounts[0]
	if first.ID != methodAnthropicOAuth || !first.Enabled || !first.Fields[0].Set {
		t.Fatalf("the account in use should come first and be set: %+v", first)
	}
	for _, account := range view.Accounts {
		if account.ID == methodOpenAIAPI && account.Fields[0].Set {
			t.Fatal("a placeholder counts as not set")
		}
	}
}

func TestSettingsChangeAccounts(t *testing.T) {
	updates, err := applySettings(settingsEnv(), t.TempDir(), settingsChange{
		Profile:  "max",
		Priority: []string{methodOpenAIAPI, methodGitHubModelsAPI, methodLMStudioLocal},
		Values: map[string]string{
			"OPENAI_API_KEY":        " sk-12345678901234567890 ",
			"GITHUB_TOKEN":          "ghp_12345678901234567890",
			"ANTHROPIC_OAUTH_TOKEN": "",
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	for key, want := range map[string]string{
		"MIRAGE_AUTH_PRIORITY":    "openai_api,github_models_api,lmstudio_local",
		"MIRAGE_AUTH_CLAUDE_CODE": "false",
		"MIRAGE_MODEL_PROFILE":    "max",
		"OPENAI_API_KEY":          "sk-12345678901234567890",
		"GITHUB_API_KEY":          "ghp_12345678901234567890",
		"ANTHROPIC_OAUTH_TOKEN":   "",
		"LMSTUDIO_API_KEY":        "lm-studio",
		"LMSTUDIO_MODEL":          defaultLMStudioModel,
	} {
		if got, ok := updates[key]; !ok || got != want {
			t.Errorf("%s = %q, want %q", key, got, want)
		}
	}
}

func TestSettingsRefuseUnusableChanges(t *testing.T) {
	claude := []string{methodAnthropicOAuth}
	for name, change := range map[string]settingsChange{
		"no account":      {Profile: "eco"},
		"unknown account": {Profile: "eco", Priority: []string{"nope"}},
		"unknown profile": {Profile: "huge", Priority: claude},
		"missing key":     {Profile: "eco", Priority: []string{methodOpenAIAPI}},
		"no login":        {Profile: "eco", Priority: []string{methodOpenAIOAuth}},
		"other setting":   {Profile: "eco", Priority: claude, Values: map[string]string{"POSTGRES_PASSWORD": "x"}},
		"extra line":      {Profile: "eco", Priority: claude, Values: map[string]string{"GROK_SESSION_TOKEN": "a\nPOSTGRES_PASSWORD=x"}},
		"wrong token":     {Profile: "eco", Priority: claude, Values: map[string]string{"ANTHROPIC_OAUTH_TOKEN": "sk-secretsecretsecretsecret"}},
	} {
		_, err := applySettings(settingsEnv(), t.TempDir(), change)
		if err == nil {
			t.Errorf("%s: accepted", name)
		} else if strings.Contains(err.Error(), "secretsecret") {
			t.Errorf("%s: the message repeats the secret", name)
		}
	}
}

func TestSettingsAcceptALoginOnThisComputer(t *testing.T) {
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".codex"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(home, ".codex", "auth.json"), []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	updates, err := applySettings(settingsEnv(), home, settingsChange{Profile: "eco", Priority: []string{methodOpenAIOAuth}})
	if err != nil || updates["MIRAGE_AUTH_CHATGPT"] != "true" {
		t.Fatalf("updates %v, err %v", updates, err)
	}
}

func TestSettingsKeepMethodsSetByHandAndSpecialCharacters(t *testing.T) {
	env := settingsEnv()
	env["MIRAGE_AUTH_PRIORITY"] = "anthropic_oauth,vercel_gateway_api"
	cookies := `a=1; b=$x "y" #z`
	updates, err := applySettings(env, t.TempDir(), settingsChange{
		Profile: "eco", Priority: []string{methodAnthropicOAuth}, Values: map[string]string{"GEMINI_SESSION_COOKIES": cookies},
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := updates["MIRAGE_AUTH_PRIORITY"]; got != "anthropic_oauth,vercel_gateway_api" {
		t.Errorf("priority = %q", got)
	}
	path := filepath.Join(t.TempDir(), ".env")
	if err := os.WriteFile(path, []byte("KEEP=1\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := config.SetEnvKeys(path, updates); err != nil {
		t.Fatal(err)
	}
	stored, err := config.LoadEnv(path)
	if err != nil || stored["GEMINI_SESSION_COOKIES"] != cookies || stored["KEEP"] != "1" {
		t.Fatalf("stored %v, err %v", stored, err)
	}
}

func TestSettingsAskBeforeRiskyActions(t *testing.T) {
	env := settingsEnv()
	if readSettings(env, t.TempDir()).Approvals {
		t.Fatal("asking first is off until somebody turns it on")
	}
	on, off := true, false
	for _, step := range []struct {
		choice *bool
		stored string
		shown  bool
	}{{&on, "true", true}, {nil, "true", true}, {&off, "false", false}} {
		updates, err := applySettings(env, t.TempDir(), settingsChange{Profile: "eco", Priority: []string{methodAnthropicOAuth}, Approvals: step.choice})
		if err != nil {
			t.Fatal(err)
		}
		if _, written := updates[approvalsEnv]; written != (step.choice != nil) {
			t.Fatal("a change without this setting must leave it alone")
		}
		for key, value := range updates {
			env[key] = value
		}
		if env[approvalsEnv] != step.stored || readSettings(env, t.TempDir()).Approvals != step.shown {
			t.Fatalf("stored %q, shown %v", env[approvalsEnv], readSettings(env, t.TempDir()).Approvals)
		}
	}
	// The agents read the same words; see _make_hitl.
	for value, want := range map[string]bool{"1": true, "yes": true, " ON ": true, "": false, "0": false, "No": false, "off": false, "False": false} {
		env[approvalsEnv] = value
		if readSettings(env, t.TempDir()).Approvals != want {
			t.Fatalf("%q should mean %v", value, want)
		}
	}
}

func TestApprovalFoldersBelongToTheUser(t *testing.T) {
	home := t.TempDir()
	if err := prepareApprovals(home); err != nil {
		t.Fatal(err)
	}
	for _, folder := range []string{"approvals", "approvals/requests", "approvals/decisions"} {
		info, err := os.Stat(filepath.Join(home, folder))
		if err != nil || info.Mode().Perm() != 0o700 {
			t.Fatalf("%s: %v", folder, err)
		}
	}
}

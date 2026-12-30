package cmd

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/KevinvdWeert/mirage/clients/launcher/internal/compose"
	"github.com/KevinvdWeert/mirage/clients/launcher/internal/config"
	"github.com/spf13/cobra"
)

// settingsField is one value of an account. Secret values are never printed:
// the reader only learns whether one is stored.
type settingsField struct {
	Env      string `json:"env"`
	Label    string `json:"label"`
	Secret   bool   `json:"secret"`
	Optional bool   `json:"optional"`
	Default  string `json:"default,omitempty"`
	Set      bool   `json:"set"`
	Value    string `json:"value,omitempty"`
}

type settingsAccount struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	Group string `json:"group"`
	Help  string `json:"help,omitempty"`
	// Enabled accounts are used by the agents, in the order they are listed.
	Enabled bool `json:"enabled"`
	// LoginFound reports a login made with the provider's own command.
	LoginFound bool            `json:"loginFound"`
	Fields     []settingsField `json:"fields"`

	toggle    string // MIRAGE_AUTH_* switch of a subscription
	loginFile string // relative to the home folder
}

type settingsView struct {
	Profile string `json:"profile"`
	// Approvals reports whether the agents ask before a risky action.
	Approvals      bool              `json:"approvals"`
	BackendRunning bool              `json:"backendRunning"`
	Accounts       []settingsAccount `json:"accounts"`
}

type settingsChange struct {
	Profile string `json:"profile"`
	// Approvals is left as it is when missing.
	Approvals *bool             `json:"approvals"`
	Priority  []string          `json:"priority"`
	Values    map[string]string `json:"values"`
}

const approvalsEnv = "MIRAGE_HITL__ENABLED"

var modelProfiles = []string{"eco", "max", "test"}

// settingsMirrors lists settings that must repeat another one; see onboard.go.
var settingsMirrors = map[string]string{
	"GITHUB_TOKEN":    "GITHUB_API_KEY",
	"AWS_REGION_NAME": "AWS_REGION",
}

func secretField(env, label string) settingsField {
	return settingsField{Env: env, Label: label, Secret: true}
}

func plainField(env, label, fallback string) settingsField {
	return settingsField{Env: env, Label: label, Default: fallback}
}

func subscription(id, label, toggle, loginFile, help string, fields ...settingsField) settingsAccount {
	return settingsAccount{ID: id, Label: label, Group: "subscription", Help: help, Fields: fields, toggle: toggle, loginFile: loginFile}
}

func apiAccount(id, label string, fields ...settingsField) settingsAccount {
	return settingsAccount{ID: id, Label: label, Group: "key", Fields: fields}
}

func apiKeyAccount(id, label, env string) settingsAccount {
	return apiAccount(id, label, secretField(env, "API key"))
}

func localAccount(id, label string, fields ...settingsField) settingsAccount {
	return settingsAccount{ID: id, Label: label, Group: "local", Fields: fields}
}

// settingsAccounts returns every account in methodOrder, without its state.
func settingsAccounts() []settingsAccount {
	return []settingsAccount{
		subscription(methodAnthropicOAuth, "Claude subscription", "MIRAGE_AUTH_CLAUDE_CODE", ".claude/.credentials.json",
			"Paste a token made with: claude setup-token. Without one, the login of Claude Code on this computer is used.",
			secretField("ANTHROPIC_OAUTH_TOKEN", "OAuth token")),
		apiKeyAccount(methodAnthropicAPI, "Anthropic", "ANTHROPIC_API_KEY"),
		subscription(methodOpenAIOAuth, "ChatGPT subscription", "MIRAGE_AUTH_CHATGPT", ".codex/auth.json",
			"Uses the login on this computer. Sign in with: codex login"),
		apiKeyAccount(methodOpenAIAPI, "OpenAI", "OPENAI_API_KEY"),
		subscription(methodGoogleOAuth, "Gemini Advanced", "MIRAGE_AUTH_GEMINI", ".config/gemini/tokens.json", "",
			secretField("GEMINI_SESSION_COOKIES", "Session cookies")),
		apiKeyAccount(methodGoogleAPI, "Google Gemini", "GEMINI_API_KEY"),
		apiKeyAccount(methodMiniMaxAPI, "MiniMax", "MINIMAX_API_KEY"),
		apiKeyAccount(methodDeepSeekAPI, "DeepSeek", "DEEPSEEK_API_KEY"),
		apiKeyAccount(methodXAIAPI, "xAI", "XAI_API_KEY"),
		subscription(methodGrokOAuth, "SuperGrok", "MIRAGE_AUTH_GROK", ".config/grok/tokens.json", "",
			secretField("GROK_SESSION_TOKEN", "Session token")),
		apiKeyAccount(methodMistralAPI, "Mistral", "MISTRAL_API_KEY"),
		apiKeyAccount(methodOpenRouterAPI, "OpenRouter", "OPENROUTER_API_KEY"),
		apiKeyAccount(methodNvidiaAPI, "NVIDIA NIM", "NVIDIA_API_KEY"),
		subscription(methodCopilotOAuth, "GitHub Copilot Pro", "MIRAGE_AUTH_COPILOT", ".config/copilot/tokens.json", "",
			secretField("COPILOT_REFRESH_TOKEN", "Refresh token")),
		subscription(methodPerplexityOAuth, "Perplexity Pro", "MIRAGE_AUTH_PERPLEXITY", ".config/perplexity/tokens.json", "",
			secretField("PERPLEXITY_SESSION_TOKEN", "Session token")),
		apiAccount(methodBedrockAPI, "AWS Bedrock",
			secretField("AWS_ACCESS_KEY_ID", "Access key ID"),
			secretField("AWS_SECRET_ACCESS_KEY", "Secret access key"),
			plainField("AWS_REGION_NAME", "Region", "us-east-1")),
		apiAccount(methodVertexAPI, "Google Vertex AI",
			plainField("GOOGLE_APPLICATION_CREDENTIALS", "Path to the service account file", ""),
			plainField("VERTEXAI_PROJECT", "Project", ""),
			plainField("VERTEXAI_LOCATION", "Location", "us-central1")),
		apiAccount(methodAzureAPI, "Azure OpenAI",
			secretField("AZURE_API_KEY", "API key"),
			plainField("AZURE_API_BASE", "Address", ""),
			plainField("AZURE_API_VERSION", "API version", defaultAzureAPIVersion)),
		apiAccount(methodGitHubModelsAPI, "GitHub Models", secretField("GITHUB_TOKEN", "Personal access token")),
		apiKeyAccount(methodGroqAPI, "Groq", "GROQ_API_KEY"),
		apiKeyAccount(methodTogetherAPI, "Together AI", "TOGETHER_API_KEY"),
		apiKeyAccount(methodFireworksAPI, "Fireworks AI", "FIREWORKS_API_KEY"),
		apiKeyAccount(methodCohereAPI, "Cohere", "COHERE_API_KEY"),
		apiKeyAccount(methodMoonshotAPI, "Moonshot", "MOONSHOT_API_KEY"),
		apiKeyAccount(methodKimiAPI, "Kimi for Coding", "KIMI_API_KEY"),
		apiKeyAccount(methodZaiAPI, "Z.ai", "ZAI_API_KEY"),
		apiKeyAccount(methodDashscopeAPI, "Alibaba DashScope", "DASHSCOPE_API_KEY"),
		localAccount(methodLMStudioLocal, "LM Studio",
			plainField("LMSTUDIO_API_BASE", "Address", defaultLMStudioAPIBase),
			plainField("LMSTUDIO_MODEL", "Model", defaultLMStudioModel)),
		localAccount(methodOllamaLocal, "Ollama",
			plainField("OLLAMA_API_BASE", "Address", defaultOllamaAPIBase),
			plainField("OLLAMA_MODEL", "Model", defaultOllamaModel)),
		apiAccount(methodOllamaCloud, "Ollama Cloud",
			secretField("OLLAMA_CLOUD_API_KEY", "API key"),
			plainField("OLLAMA_CLOUD_API_BASE", "Address", "https://ollama.com"),
			plainField("OLLAMA_CLOUD_MODEL", "Model", "")),
		apiAccount(methodCustomOpenAIAPI, "Other OpenAI-compatible service",
			secretField("CUSTOM_OPENAI_API_KEY", "API key"),
			plainField("CUSTOM_OPENAI_API_BASE", "Address", ""),
			plainField("CUSTOM_OPENAI_MODEL", "Model", "")),
	}
}

func splitPriority(value string) []string {
	var methods []string
	for _, method := range strings.Split(value, ",") {
		if method = strings.TrimSpace(method); method != "" && !slices.Contains(methods, method) {
			methods = append(methods, method)
		}
	}
	return methods
}

func readSettings(env map[string]string, home string) settingsView {
	accounts := settingsAccounts()
	priority := splitPriority(env["MIRAGE_AUTH_PRIORITY"])
	for i := range accounts {
		account := &accounts[i]
		account.Enabled = slices.Contains(priority, account.ID)
		if account.loginFile != "" {
			info, err := os.Stat(filepath.Join(home, account.loginFile))
			account.LoginFound = err == nil && info.Mode().IsRegular()
		}
		if account.Fields == nil {
			account.Fields = []settingsField{}
		}
		for j := range account.Fields {
			field := &account.Fields[j]
			value := strings.TrimSpace(env[field.Env])
			field.Set = !config.IsPlaceholder(value)
			if field.Set && !field.Secret {
				field.Value = value
			}
		}
	}
	// Accounts in use come first, in the order the agents try them.
	rank := func(account settingsAccount) int {
		if position := slices.Index(priority, account.ID); position >= 0 {
			return position
		}
		return len(priority)
	}
	slices.SortStableFunc(accounts, func(a, b settingsAccount) int { return rank(a) - rank(b) })
	approvals := !slices.Contains([]string{"", "0", "false", "no", "off"}, strings.ToLower(strings.TrimSpace(env[approvalsEnv])))
	return settingsView{Profile: config.Get(env, "MIRAGE_MODEL_PROFILE", "eco"), Approvals: approvals, Accounts: accounts}
}

// checkValue refuses values that would not survive the settings file intact.
// It never repeats the value: it may be a secret.
func checkValue(field settingsField, value string) error {
	for _, r := range value {
		if r < ' ' || r == 0x7f || r == '\'' {
			return fmt.Errorf("contains a character that cannot be stored")
		}
	}
	if field.Env == "ANTHROPIC_OAUTH_TOKEN" {
		return optionalClaudeOAuthToken(value)
	}
	if slices.Contains(config.APIKeyNames, field.Env) {
		if reason := config.CheckKeyFormat(field.Env, value); reason != "" {
			return fmt.Errorf("%s", reason)
		}
	}
	return nil
}

// quoteValue keeps Compose from expanding or cutting off a value.
func quoteValue(value string) string {
	if strings.ContainsAny(value, " $#\"\\`") {
		return "'" + value + "'"
	}
	return value
}

// applySettings turns a requested change into settings-file values. Only
// settings of a known account can be written.
func applySettings(env map[string]string, home string, change settingsChange) (map[string]string, error) {
	if !slices.Contains(modelProfiles, change.Profile) {
		return nil, fmt.Errorf("unknown model profile")
	}
	accounts := settingsAccounts()
	byID := make(map[string]settingsAccount, len(accounts))
	fields := make(map[string]settingsField)
	labels := make(map[string]string)
	for _, account := range accounts {
		byID[account.ID] = account
		for _, field := range account.Fields {
			fields[field.Env] = field
			labels[field.Env] = account.Label + ", " + strings.ToLower(field.Label[:1]) + field.Label[1:]
		}
	}

	next := make(map[string]string, len(env))
	for key, value := range env {
		next[key] = value
	}
	updates := map[string]string{"MIRAGE_MODEL_PROFILE": change.Profile}
	if change.Approvals != nil {
		updates[approvalsEnv] = boolStr(*change.Approvals)
	}
	set := func(key, value string) {
		next[key] = value
		updates[key] = quoteValue(value)
		if mirror, ok := settingsMirrors[key]; ok {
			next[mirror] = value
			updates[mirror] = quoteValue(value)
		}
	}
	for key, value := range change.Values {
		field, ok := fields[key]
		if !ok {
			return nil, fmt.Errorf("unknown setting")
		}
		value = strings.TrimSpace(value)
		if value != "" {
			if err := checkValue(field, value); err != nil {
				return nil, fmt.Errorf("%s: %w", labels[key], err)
			}
		}
		set(key, value)
	}

	known := splitPriority(strings.Join(change.Priority, ","))
	if len(known) == 0 {
		return nil, fmt.Errorf("turn on at least one account")
	}
	// Methods set by hand that this screen does not know keep their place at
	// the end instead of disappearing.
	for _, method := range splitPriority(env["MIRAGE_AUTH_PRIORITY"]) {
		if _, ok := byID[method]; !ok && !slices.Contains(known, method) {
			known = append(known, method)
		}
	}
	previous := splitPriority(env["MIRAGE_AUTH_PRIORITY"])
	for _, method := range known {
		account, ok := byID[method]
		if !ok {
			if slices.Contains(previous, method) {
				continue
			}
			return nil, fmt.Errorf("unknown account")
		}
		if account.loginFile != "" {
			info, err := os.Stat(filepath.Join(home, account.loginFile))
			if err == nil && info.Mode().IsRegular() {
				continue
			}
		}
		if len(account.Fields) == 0 {
			return nil, fmt.Errorf("%s: no login found on this computer", account.Label)
		}
		for _, field := range account.Fields {
			if !config.IsPlaceholder(strings.TrimSpace(next[field.Env])) {
				continue
			}
			if field.Default == "" {
				return nil, fmt.Errorf("%s: fill in the field %q", account.Label, field.Label)
			}
			set(field.Env, field.Default)
		}
		if method == methodLMStudioLocal {
			// Any text will do, but an empty key breaks the request header.
			updates["LMSTUDIO_API_KEY"] = "lm-studio"
		}
	}
	updates["MIRAGE_AUTH_PRIORITY"] = strings.Join(known, ",")
	for _, account := range accounts {
		if account.toggle != "" {
			updates[account.toggle] = boolStr(slices.Contains(known, account.ID))
		}
	}
	return updates, nil
}

func backendRunning() bool {
	rows, err := compose.New().PsJSON()
	return err == nil && len(rows) > 0
}

var settingsCmd = &cobra.Command{
	Use:   "settings",
	Short: "Show or change accounts, the model profile and approvals, for the desktop app",
	Long: `Print the accounts, the model profile and whether the agents ask before a
risky action, as JSON. Secrets are not printed;
the output only says whether one is stored.

With --apply, read a change as JSON from standard input and store it. A change
takes effect when the agents are started again.

With --check, ask Anthropic whether the Claude token works and compare its
account with the Claude Code login on this computer. No model is used.`,
	Example: "  mirage cli settings\n  mirage cli settings --apply < change.json",
	Args:    cobra.NoArgs,
	RunE: func(cmd *cobra.Command, args []string) error {
		apply, err := cmd.Flags().GetBool("apply")
		if err != nil {
			return err
		}
		if !config.EnvExists() {
			return fmt.Errorf("Mirage is not set up yet. Run: mirage cli onboard")
		}
		env, err := config.LoadEnv(config.EnvPath())
		if err != nil {
			return err
		}
		home, err := os.UserHomeDir()
		if err != nil {
			return fmt.Errorf("locate home directory: %w", err)
		}
		if check, err := cmd.Flags().GetBool("check"); err != nil {
			return err
		} else if check {
			return json.NewEncoder(cmd.OutOrStdout()).Encode(runClaudeCheck(env, home))
		}
		if apply {
			var change settingsChange
			decoder := json.NewDecoder(io.LimitReader(cmd.InOrStdin(), 1<<20))
			decoder.DisallowUnknownFields()
			if err := decoder.Decode(&change); err != nil {
				// The decoder's message can quote its input.
				return fmt.Errorf("the change could not be read")
			}
			updates, err := applySettings(env, home, change)
			if err != nil {
				return err
			}
			if err := config.SetEnvKeys(config.EnvPath(), updates); err != nil {
				return err
			}
			if env, err = config.LoadEnv(config.EnvPath()); err != nil {
				return err
			}
		}
		view := readSettings(env, home)
		view.BackendRunning = backendRunning()
		return json.NewEncoder(cmd.OutOrStdout()).Encode(view)
	},
}

func init() {
	settingsCmd.Flags().Bool("apply", false, "Read a change as JSON from standard input and store it")
	settingsCmd.Flags().Bool("check", false, "Show which Claude account the agents use")
	settingsCmd.MarkFlagsMutuallyExclusive("apply", "check")
	rootCmd.AddCommand(settingsCmd)
}

package cmd

import (
	"fmt"
	"os"
	"path/filepath"

	"github.com/KevinvdWeert/mirage/clients/launcher/internal/compose"
	"github.com/KevinvdWeert/mirage/clients/launcher/internal/config"
	"github.com/spf13/cobra"
)

var mcpCmd = &cobra.Command{
	Use:   "mcp",
	Short: "Connect coding agents to a running Mirage instance",
	Long: `Expose Mirage's MCP tools to coding agents over the Model
Context Protocol (MCP).

Start Mirage first ('mirage cli start'), then point your coding
agent at this MCP server so it can drive a running Mirage
instance: check status and health, read logs, and follow engagement
workflows.`,
	Example: `  mirage cli mcp serve             Serve Mirage MCP tools over stdio

  # Register with Claude Code (run after 'mirage cli start'):
  claude mcp add mirage -- mirage cli mcp serve`,
}

var mcpServeCmd = &cobra.Command{
	Use:   "serve",
	Short: "Serve Mirage MCP tools over stdio",
	Long:  "Serve Mirage MCP tools over stdio for Claude Code, Codex, or another MCP client. Start Mirage first.",
	Args:  cobra.NoArgs,
	RunE: func(cmd *cobra.Command, args []string) error {
		home := config.MirageHome()
		for _, name := range []string{"docker-compose.yml", ".env"} {
			if _, err := os.Stat(filepath.Join(home, name)); err != nil {
				return fmt.Errorf("Mirage is not installed at %s; run mirage cli onboard first: %w", home, err)
			}
		}
		return compose.New().RunMCPStdio()
	},
}

func init() {
	mcpCmd.AddCommand(mcpServeCmd)
	rootCmd.AddCommand(mcpCmd)
}

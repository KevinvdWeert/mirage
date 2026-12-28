package cmd

import (
	"github.com/KevinvdWeert/mirage/clients/launcher/internal/compose"
	"github.com/KevinvdWeert/mirage/clients/launcher/internal/ui"
	"github.com/spf13/cobra"
)

var healthCmd = &cobra.Command{
	Use:     "kg-health",
	Aliases: []string{"graph-health"},
	Short:   "Run LangGraph health diagnostics",
	Long: `Run LangGraph health diagnostics inside the running langgraph
service (python -m mirage.tools.research.health) and print the
report. Exit code 0 when healthy, 1 otherwise.

The stack must be running: start it with 'mirage cli start' first,
and inspect service logs with 'mirage cli logs langgraph' when a
check fails.`,
	Example: `  mirage cli kg-health                  Run diagnostics (also: mirage cli graph-health)
  mirage cli kg-health 2>/dev/null      Suppress container log noise`,
	RunE: func(cmd *cobra.Command, args []string) error {
		ui.Info("Running LangGraph health diagnostics...")
		return compose.New().Exec("langgraph", "python", "-m", "mirage.tools.research.health")
	},
}

func init() {
	rootCmd.AddCommand(healthCmd)
}

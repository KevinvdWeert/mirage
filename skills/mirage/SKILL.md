---
name: mirage
description: Operate the Mirage security platform through its CLI when the user asks to set up, diagnose, run, resume, or inspect a Mirage engagement or local Blue Cell. Use for Mirage operations, not general security advice or standalone scanner commands.
license: Apache-2.0
metadata:
  homepage: "https://github.com/KevinvdWeert/mirage"
---

# Mirage CLI

Wrap the installed `mirage` command. Check its version and help before
choosing commands; installed releases may differ from repository `main`.

```bash
mirage cli --version
mirage cli --help
mirage cli status --json
mirage cli doctor --json
```

If the command is missing, use the project's
[installation guide](https://github.com/KevinvdWeert/mirage#install).
Do not install a similarly named Python package as a launcher replacement.
For first-time configuration use `mirage cli onboard`; it needs an interactive
terminal and provider input. Never include credentials in a report.

## Run and resume

`mirage cli start` starts services and opens an interactive terminal UI. Run it
in a persistent PTY when the host agent supports terminal interaction. Read the
screen, enter the requested input, and inspect the resulting screen before
sending another action. Without interactive terminal access, hand the exact
command to the operator. Do not claim that a background shell launch completed
an engagement.

```bash
mirage cli start
mirage cli --resume             # choose a saved session
mirage cli --resume=<thread-id> # resume a known session
mirage cli --continue           # continue the latest session
```

New engagements prompt for a name, in-scope targets and exclusions, then show
the normalized scope for review. Optional discovery suggestions are included
only when selected. Use the user's authorization; ask only for missing scope
information. Saved scopes are retained. There is no separate
`/mode red approve` command or approval marker. Plan is optional. Enter `/help` inside
the terminal for commands supported by that running version.

Slash commands such as `/status`, `/sessions`, `/mode`, `/blue`, `/web`, and
`/export` are terminal input, not shell subcommands. Do not invent shell forms
like `mirage cli scan`, `mirage blue up`, or `mirage cli start --target`.
See [examples.md](examples.md) for terminal, service, and result workflows.

## Inspect and report

Use `mirage cli status --json` for service state and `mirage cli doctor --json`
for diagnostics. Use `mirage cli engagements` to list local workspaces and
`mirage cli logs --engagement <name-or-thread-id> --limit 20` to replay recent
conversation messages. `mirage cli logs langgraph` follows service logs; bound
the observation with the host terminal timeout or interrupt it after the needed
sample. Consult `logs --help` first.
A running container does not establish engagement progress or completion.

Read the conversation and actual workspace `findings/FIND-*.md` and `report/`
artifacts when available. Report observed state, evidence paths, verification
status, and remaining work. Missing artifacts do not establish a clean result.
Exiting the UI leaves services running; use `mirage cli stop` when the user
requests stack shutdown. `update`, `onboard --reset`, and `remove` change the
installation: use them only when the requested operation calls for them.

`mirage cli cancel <name-or-thread-id>` requests cancellation of an active
agent run and leaves services running. Use it when the user requests a run stop,
then inspect the transcript to report the observed outcome.

## Optional MCP integration

The CLI workflow does not require MCP. If the user already has Mirage MCP
tools and asks for programmatic background control or observation, use
[reference.md](reference.md) for their arguments, cursors, workspace constraints,
and findings limitations. Registering MCP is documented in the
[integration guide](https://github.com/KevinvdWeert/mirage/blob/main/docs/integrations/external-agents.md).
Do not run `mirage cli mcp serve` as a one-shot shell query; it is a persistent
stdio server. MCP tools and skill retrieval do not grant target authorization.

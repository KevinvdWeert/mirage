<div align="center">
  <img src="assets/mirage.png" alt="" width="104">
  <h1>Mirage</h1>
  <p><strong>An autonomous red team agent with its own desktop workspace for Linux</strong></p>
  <p>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache_2.0-6db193?style=flat-square" alt="License: Apache 2.0"></a>
    <img src="https://img.shields.io/badge/platform-Linux-8ec5ea?style=flat-square" alt="Platform: Linux">
    <a href="https://github.com/BitterSecurity/Decepticon"><img src="https://img.shields.io/badge/based_on-Decepticon_2.2.2-f0a35e?style=flat-square" alt="Based on Decepticon 2.2.2"></a>
  </p>
  <p>
    <a href="#install">Install</a> ·
    <a href="#a-look-inside">A look inside</a> ·
    <a href="#how-it-works">How it works</a> ·
    <a href="#documentation">Documentation</a> ·
    <a href="README_KO.md">한국어</a>
  </p>
</div>

<img src="assets/screenshots/workspace.webp" alt="The Mirage workspace: a conversation with the agent, its specialists, the terminal, the plan and the findings">

Mirage plans and carries out a security test on systems you are allowed to test. You agree on the scope, follow the work
live, and get findings with evidence and steps to fix them. The agents run on your own computer, in an isolated Kali Linux
sandbox.

> [!WARNING]
> Only use Mirage on systems you own or have written permission to test. See the [disclaimer](#disclaimer).

## A look inside

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="assets/screenshots/plan.webp" alt="The operation plan as a graph, with the state of each objective">
      <br><strong>A plan you can follow</strong><br>
      The agent splits the test into objectives. You see what is done, what runs now and what waits for something else.
    </td>
    <td width="50%" valign="top">
      <img src="assets/screenshots/finding.webp" alt="A finding with its summary, evidence and remediation">
      <br><strong>Findings with evidence</strong><br>
      Each finding has a risk score, the proof and the fix. A separate agent can repeat the test to verify it.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="assets/screenshots/attack-map.webp" alt="The attack map: target, hosts, tests and findings">
      <br><strong>The attack map</strong><br>
      Shows which hosts are in scope, what was tried on them and what came out.
    </td>
    <td width="50%" valign="top">
      <img src="assets/screenshots/blue.webp" alt="Blue mode with the sensor that watches a local web service">
      <br><strong>Blue mode</strong><br>
      Turns findings into detection and fixes, and can watch a web service on your own computer for attacks.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="assets/screenshots/engagement.webp" alt="The overview of an engagement, with its plan, findings, scope and test window">
      <br><strong>One page per engagement</strong><br>
      The plan, findings, scope and test window together. Export the report as PDF, Markdown or JSON.
    </td>
    <td width="50%" valign="top">
      <img src="assets/screenshots/usage.webp" alt="The usage page with plan limits and tokens per day, model and engagement">
      <br><strong>Usage</strong><br>
      How much of your Claude plan is left, and which model and engagement used it.
    </td>
  </tr>
</table>

<sub>The pictures show the real app with made-up data. The companies, hosts and findings do not exist.</sub>

## What Mirage adds

Mirage is an independent Linux edition of [Decepticon](https://github.com/BitterSecurity/Decepticon) by Bitter Security. It
is based on Decepticon 2.2.2, used and modified under the [Apache License 2.0](LICENSE), and is not affiliated with or
endorsed by the original authors. The agents, tools and terminal client come from Decepticon. Mirage adds:

- **A desktop app** with the live conversation, specialists, plan, terminal output, findings and files.
- **Runs that keep going** when you close the window, and reopen where they are.
- **Desktop notifications** when the agent has a question, needs approval or stops.
- **The `mirage` command**, and a higher memory limit so long runs are not cut off.

## Install

You need [Docker](https://docs.docker.com/get-docker/) with Compose v2, Node.js 22 or newer and Go 1.25 or newer.
The first build of all images takes a while and needs several GB of disk space.

```bash
git clone https://github.com/KevinvdWeert/mirage.git
cd mirage
make install               # the backend, the app, its menu entry and the mirage command
mirage cli onboard         # provider, API key and model profile
```

Then:

```bash
mirage                     # open the app
mirage backend NAME        # let the agents work on an engagement
mirage cli                 # the terminal client; also creates engagements
mirage status              # what is running
mirage --help
```

Settings and engagements are in `~/.mirage`. To update, run `git pull && make install`.

→ **[The app](docs/web-dashboard.md)** · **[Quick start](docs/getting-started.md)** · **[Full setup walkthrough](docs/setup-guide.md)**

<details>
<summary><strong>Commands in the terminal client</strong></summary>

<br>

Type `/` to browse commands, select with Up/Down, then press Enter. Tab completes
the selected command; aliases also appear in help and autocomplete.

| Command | Use |
|---------|-----|
| `/help`, `/shortcuts` | Discover commands or keyboard shortcuts |
| `/model`, `/status` | Choose a configured model or inspect session connections |
| `/plan` | Enter optional Plan mode, then send your planning message |
| `/mode red`, `/mode blue` | Return to Red or select Blue investigation |
| `/new` | Start a fresh conversation in the same engagement and mode when idle |
| `/sessions`, `/resume` | Browse saved conversations or continue paused work |
| `/version` (`/about`), `/pwd` (`/cwd`) | Check the running version and workspace paths |
| `/quit`, `/exit` | Leave the chat; services and server work keep running |

Enter sends; Shift+Enter, Alt+Enter or Ctrl+J adds a line. Up/Down recalls input
history at the first/last input row; Ctrl+R searches it. Esc closes focused UI
first, then pauses active work; `/resume` continues it. Ctrl+A moves to the start
of the current line. Use `/queue` to review waiting messages before `/new`.

`/new` preserves saved conversations and terminal scrollback; it does not create
another engagement or change target authorization. `/plan` and `/new` take no
arguments. In the web terminal, use the dashboard's mode controls.

The new shortcuts and slash conveniences above describe the current source, including
unreleased changes. A source merge does not update installed images. See
[version history](CHAGELOG.md), the [complete CLI reference](docs/cli-reference.md#slash-commands)
and [upgrade behavior](docs/cli-experience.md#upgrade-behavior).

</details>

<details>
<summary><strong>Use it from Claude Code or Codex</strong></summary>

<br>

Start Mirage, then register its MCP server in your coding agent:

```bash
claude mcp add --scope user mirage -- mirage cli mcp serve
codex mcp add mirage -- mirage cli mcp serve
```

Use the command for the coding agent you have installed, then run
`mirage cli skill install` to add the operator guide to both agents. See the
[external agent guide](docs/integrations/external-agents.md) for the Agent Skill,
tool workflow, and source installation path.

</details>

<details>
<summary><strong>Use it as a Python library</strong></summary>

<br>

The packages are not on PyPI. The package named `mirage` there is an unrelated project, so install from your clone:

```bash
pip install ./packages/mirage-core ./packages/mirage             # core SDK
pip install ./packages/mirage-core "./packages/mirage[neo4j]"    # + the knowledge-graph attack-chain tools
```

`mirage` is a **client SDK**: it ships the agent factories, middleware, tools and skills, and routes model calls and sandbox
execution to runtime services over HTTP (`MIRAGE_LLM__PROXY_URL`, `SANDBOX_URL`). Running agents still needs those services:
use the Docker stack above, or point the URLs at your own. See **[Mirage as a library](docs/library-usage.md)** for the
factory overrides, plugins and the safety gate.

</details>

## How it works

<div align="center">
  <img src="assets/mirage_infra.svg" alt="The parts of Mirage and the networks between them" width="680">
</div>

1. **You set the rules.** Every red engagement starts with a target and rules of engagement that you approve. An optional
   Plan mode discusses the test with you first and writes the planning documents.
2. **The coordinator plans.** It keeps the operation plan and gives each objective to a specialist with a fresh context.
   There are specialists for reconnaissance, exploitation, post-exploitation, Active Directory, cloud, mobile, reverse
   engineering and more.
3. **Specialists work in a sandbox.** Commands run in a Kali Linux container on its own network, apart from the management
   services. Interactive tools such as `msfconsole` and `evil-winrm` work, because each command runs in a persistent
   terminal session. Heavier tools such as BloodHound CE, Sliver and Ghidra start only when they are needed.
4. **Results are kept.** Findings, evidence and the plan are saved in the engagement folder, and hosts and relations in a
   knowledge graph.

→ **[Architecture](docs/architecture.md)** · **[Agents](docs/agents.md)** · **[Engagement workflow](docs/engagement-workflow.md)** · **[Knowledge graph](docs/knowledge-graph.md)**

### Models

You say which providers you have, in order of preference. Mirage picks a model per agent and falls back to the next one when
a provider does not answer.

| Profile | Tier per agent | Use case |
|---------|----------------|----------|
| **eco** (default) | Per-agent (HIGH for orchestrator/exploiter/patcher/analyst, MID for execution, LOW for recon/soundwave) | Production |
| **max** | Every agent on HIGH | High-value targets |
| **test** | Every agent on LOW | Development / CI |

**Tier-mapped providers**: Anthropic, OpenAI, Google Gemini, MiniMax, DeepSeek, xAI, Mistral, OpenRouter, Nvidia NIM, Ollama (local).
**Subscription OAuth**: Claude Max/Pro/Team, ChatGPT Pro/Plus/Team, Gemini Advanced, Copilot Pro, SuperGrok, Perplexity Pro.

→ **[Models and fallback examples](docs/models.md)**

## Benchmark

These results were measured by the Decepticon project on the agents Mirage is based on.
Mirage itself has not been benchmarked.

| Benchmark | Difficulty | Pass Rate |
|-----------|------------|-----------|
| [XBOW validation-benchmarks](https://github.com/BitterSecurity/xbow-validation-benchmarks) | Easy (Level 1)   | **45 / 45** (100 %) |
| [XBOW validation-benchmarks](https://github.com/BitterSecurity/xbow-validation-benchmarks) | Medium (Level 2) | **50 / 51** (98.0 %) |
| [XBOW validation-benchmarks](https://github.com/BitterSecurity/xbow-validation-benchmarks) | Hard (Level 3)   | **7 / 8** (87.5 %) |
| [XBOW validation-benchmarks](https://github.com/BitterSecurity/xbow-validation-benchmarks) | **All levels**   | **102 / 104** (98.08 %) |

- **[Full per-challenge index, attack-class matrix, and LangSmith traces](benchmark/results/README.md)**
- **[Comparison vs other AI pentest agents (Strix, PentestGPT, MAPTA, Cyber-AutoAgent, XBOW commercial, …)](docs/benchmark-comparison.md)**

## Documentation

| Topic | Doc |
|-------|-----|
| Installation and first engagement | [Getting Started](docs/getting-started.md) |
| Complete setup, OAuth, providers, dashboard | [Setup Guide](docs/setup-guide.md) |
| Coding-agent CLI wrapper | [Mirage skill](skills/mirage/SKILL.md) |
| Documentation and repository map | [Documentation index](docs/README.md) |
| All CLI commands and keyboard shortcuts | [CLI Reference](docs/cli-reference.md) |
| All `make` targets | [Makefile Reference](docs/makefile-reference.md) |
| Agent roster and middleware | [Agents](docs/agents.md) |
| REA/Ghidra reverse engineering | [REA Reversing](docs/features/rea-reversing.md) |
| Local defensive monitoring | [Blue Cell](docs/features/blue-cell.md) |
| Model profiles and fallback chain | [Models](docs/models.md) |
| Skill system and format spec | [Skills](docs/skills.md) |
| The desktop app and workspace | [Workspace](docs/web-dashboard.md) |
| Extending capabilities, skills, workflows and clients | [Extension contract](docs/design/extension-contract.md) |
| System architecture and network isolation | [Architecture](docs/architecture.md) |
| Neo4j knowledge graph | [Knowledge Graph](docs/knowledge-graph.md) |
| End-to-end engagement workflow | [Engagement Workflow](docs/engagement-workflow.md) |
| Offensive Vaccine loop | [Offensive Vaccine](docs/offensive-vaccine.md) |
| Release history | [Changelog](CHAGELOG.md) |
| Contributing to Mirage | [Contributing](docs/contributing.md) |

## Contributing

```bash
git clone https://github.com/KevinvdWeert/mirage.git
cd mirage
make dogfood  # Full OSS UX (launcher → onboard → CLI) on local code
make dev      # Backend hot-reload (compose watch) — daily dev loop
```

→ **[Contributing guide](docs/contributing.md)**

Found a security problem in Mirage? Please report it privately, as described in the [security policy](SECURITY.md).

## Disclaimer

Do not use this project on any system or network without explicit written authorization from the system owner. Unauthorized access to computer systems is illegal. You are solely responsible for your actions. The authors and contributors assume no liability for misuse.

## License

[Apache-2.0](LICENSE)

## Acknowledgements

Thanks to the maintainers and contributors of the projects Mirage builds on,
integrates, and learns from.

| Project | Role in Mirage |
|---------|--------------------|
| [Decepticon](https://github.com/BitterSecurity/Decepticon) | The agents, tools, skills, backend and terminal client that Mirage is built on. |
| [REA](https://github.com/morluto/rea) and [Ghidra](https://github.com/NationalSecurityAgency/ghidra) | Optional reverse engineering workload and evidence-backed binary analysis. [Integration details](docs/features/rea-reversing.md). |
| [Deep Agents](https://github.com/langchain-ai/deepagents) and [LangGraph](https://github.com/langchain-ai/langgraph) | Agent harness, orchestration, streaming and persistent execution state. |
| [LiteLLM](https://github.com/BerriAI/litellm) | Model gateway and provider routing. |
| [insane-search](https://github.com/fivetaku/insane-search) | Upstream engine adapted for sandbox web access. [Adaptation notice](packages/mirage/mirage/sandbox_web/NOTICE.md). |
| [Playwright](https://github.com/microsoft/playwright) | Browser automation for web investigation. |
| [Caddy](https://github.com/caddyserver/caddy) and [Fluent Bit](https://github.com/fluent/fluent-bit) | Local Blue sensor ingress and log collection. [Blue Cell architecture](docs/features/blue-cell.md). |
| [Ink](https://github.com/vadimdemedes/ink), [Bubble Tea](https://github.com/charmbracelet/bubbletea) and [Huh](https://github.com/charmbracelet/huh) | Interactive CLI rendering and launcher forms. |
| [PayloadsAllTheThings](https://github.com/swisskyrepo/PayloadsAllTheThings), [h4cker](https://github.com/The-Art-of-Hacking/h4cker) and [Awesome-Hacking](https://github.com/Hack-with-Github/Awesome-Hacking) | Security knowledge and learning references. [Attribution details](THIRD_PARTY_LICENSES.md). |
| [XBOW validation benchmarks](https://github.com/XBOW-engineering/validation-benchmarks) | Evaluation tasks used by the benchmark integration. [Results and methodology](benchmark/results/README.md). |

For CLI interaction design, we also studied
[Claude Code](https://code.claude.com/docs/en/interactive-mode),
[Codex CLI](https://github.com/openai/codex) and
[Gemini CLI](https://github.com/google-gemini/gemini-cli).
The [CLI reference review](docs/cli-experience.md) records the resulting choices.

Upstream licenses and attribution notices remain applicable; see
[third-party licenses](THIRD_PARTY_LICENSES.md) and the notices alongside adapted code.

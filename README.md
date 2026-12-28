<div align="center">
  <img src="assets/mirage.png" alt="Mirage" width="112">
</div>

<h1 align="center">Mirage</h1>

<p align="center">Autonomous red team agent with its own desktop workspace for Linux</p>

<p align="center"><a href="README.md">English</a> · <a href="README_KO.md">한국어</a></p>

---

Mirage is a private Linux edition of [Decepticon](https://github.com/BitterSecurity/Decepticon) by
Bitter Security. It is based on Decepticon 2.2.2, used and modified under the
[Apache License 2.0](LICENSE), and is not affiliated with or endorsed by the original authors.

**What Mirage adds**

- A desktop app with a live conversation, specialists, the operation plan, terminal output, findings and files.
- Runs keep going when you close the window, and reopen where they are.
- Desktop notifications when the agent has a question, needs approval or stops.
- The `mirage` command, and a higher memory limit so long runs are not cut off.

## Install

You need [Docker](https://docs.docker.com/get-docker/) with Compose v2, Node.js 22 or newer, and the agent backend.
The backend is the published Decepticon 2.2.2 stack; Mirage does not build its own images.

```bash
curl -fsSL https://decepticon.red/install | VERSION=2.2.2 bash   # the agent backend
git clone https://github.com/KevinvdWeert/mirage.git
cd mirage
make install-desktop       # the app, its menu entry and the mirage command
mirage cli onboard         # provider, API key and model profile
```

## Use

```bash
mirage                     # open the app
mirage backend NAME        # let the agents work on an engagement
mirage cli                 # the terminal client; also creates engagements
mirage status              # what is running
mirage --help
```

`mirage cli` passes everything after it to the installed launcher. That launcher, the `decepticon` Python packages,
the containers, `~/.decepticon` and the `DECEPTICON_*` settings keep their technical names, because the backend
images and your saved sessions depend on them.

→ **[The app](docs/web-dashboard.md)** · **[Quick start](docs/getting-started.md)** · **[Full setup walkthrough](docs/setup-guide.md)**

### Inside the interactive CLI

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

### Use from Claude Code or Codex

After starting Mirage, register its MCP server in your coding agent:

```bash
claude mcp add --scope user decepticon -- mirage cli mcp serve
codex mcp add decepticon -- mirage cli mcp serve
```

Use the command for the coding agent you have installed, then run
`mirage cli skill install` to add the operator guide to both agents. See the
[external agent guide](docs/integrations/external-agents.md) for the Agent Skill,
tool workflow, and source installation path.

### Use as a library (pip)

Building on top of the agents — a product, a research integration, or a custom orchestrator? Install the SDK from PyPI:

```bash
pip install decepticon              # core SDK
pip install "decepticon[neo4j]"     # + the knowledge-graph attack-chain tools
```

`decepticon` is a **client SDK**: it ships the agent factories, middleware, tools, and skills, and routes LLM calls and sandbox execution to runtime services over HTTP (`DECEPTICON_LLM__PROXY_URL`, `SANDBOX_URL`). Running agents still needs those services — use the Docker stack above, or point the URLs at your own equivalents. See **[Mirage as a library](docs/library-usage.md)** for the factory override surface, declarative `PluginBundle` plugins, and the safety gate.

---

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

---

## What is Mirage?

The "AI + hacking" space is full of demos that run nmap and print a report. That's not what this is.

**Mirage is a professional autonomous Red Team agent.** It executes realistic attack chains — reconnaissance, exploitation, privilege escalation, lateral movement, C2 — the way a real adversary would, not the way a scanner does.

Every Red engagement starts with an operator-approved target and RoE. Optional Plan mode adds Soundwave's discussion and seven planning documents alongside the read-only RoE. The execution orchestrator owns OPPLAN; Plan is not required for Red.

→ **[Engagement workflow deep dive](docs/engagement-workflow.md)**

---

## Why Mirage?

**Real kill chains, not checkbox scans.** Mirage reads an OPPLAN and pursues objectives through whatever path opens up — pivoting, adapting, chaining techniques.

**Interactive shells, actually.** Real offensive tools are interactive (`msfconsole`, `sliver-client`, `evil-winrm`). Mirage runs every command inside persistent tmux sessions with automatic prompt detection — so when a tool drops into an interactive prompt, the agent sends follow-up commands without workarounds.

**Hardened sandbox isolation.** All commands run inside a Kali Linux sandbox on a dedicated operational network (`sandbox-net`), separate from the management plane (`decepticon-net`). LangGraph drives the sandbox via the Docker socket. → **[Architecture](docs/architecture.md)**

**Offense serves defense.** The planned [Offensive Vaccine](docs/offensive-vaccine.md) loop will turn findings into defense improvements through an attack → defend → verify cycle.

---

## Architecture

<div align="center">
  <img src="assets/mirage_infra.svg" alt="Mirage Infrastructure" width="680">
</div>

Two-network design. The **always-on** management plane (LiteLLM, PostgreSQL, Skillogy, LangGraph) and the always-on sandbox plane stay up across the whole engagement; everything else is **dynamic-spawn** — the workspace runs on the host when you open the app, and specialist workloads (BloodHound CE, Sliver C2, REA/Ghidra, …) come up only when the orchestrator calls `ops_start(...)` (see [ADR-0006](docs/adr/0006-agent-driven-container-lifecycle.md)). Networks: management on `decepticon-net`; sandbox + C2 server + targets on `sandbox-net`. Neo4j is dual-homed so the agent (on management) can persist findings written from inside the sandbox.

→ **[Architecture deep dive](docs/architecture.md)** · **[Knowledge graph](docs/knowledge-graph.md)**

---

## Agents

16 specialist agents organized by kill chain phase, with a fresh context window per objective — no accumulated noise.

Orchestration · Reconnaissance · Exploitation · Post-Exploitation · Vulnerability Research · Domain Specialists (AD, Cloud, Smart Contracts, Reversing, Analyst).

→ **[Full agent roster and middleware stack](docs/agents.md)**

---

## Models & Providers

Tier-based, credentials-aware fallback chain. You declare which credentials you have in priority order; Mirage builds the primary→fallback chain at every tier from there.

| Profile | Tier per agent | Use case |
|---------|----------------|----------|
| **eco** (default) | Per-agent (HIGH for orchestrator/exploiter/patcher/analyst, MID for execution, LOW for recon/soundwave) | Production |
| **max** | Every agent on HIGH | High-value targets |
| **test** | Every agent on LOW | Development / CI |

**Tier-mapped providers**: Anthropic, OpenAI, Google Gemini, MiniMax, DeepSeek, xAI, Mistral, OpenRouter, Nvidia NIM, Ollama (local).
**Subscription OAuth**: Claude Max/Pro/Team, ChatGPT Pro/Plus/Team, Gemini Advanced, Copilot Pro, SuperGrok, Perplexity Pro.

Configure via `mirage cli onboard`. → **[Full model reference & fallback examples](docs/models.md)**

---

## Documentation

| Topic | Doc |
|-------|-----|
| Installation and first engagement | [Getting Started](docs/getting-started.md) |
| Complete setup, OAuth, providers, dashboard | [Setup Guide](docs/setup-guide.md) |
| Coding-agent CLI wrapper | [Mirage skill](skills/decepticon/SKILL.md) |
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

---

## Contributing

```bash
git clone https://github.com/KevinvdWeert/mirage.git
cd mirage
make dogfood  # Full OSS UX (launcher → onboard → CLI) on local code
make dev      # Backend hot-reload (compose watch) — daily dev loop
```

→ **[Contributing guide](docs/contributing.md)**

---

## Disclaimer

Do not use this project on any system or network without explicit written authorization from the system owner. Unauthorized access to computer systems is illegal. You are solely responsible for your actions. The authors and contributors assume no liability for misuse.

---

## License

[Apache-2.0](LICENSE)

---

## Acknowledgements

Thanks to the maintainers and contributors of the projects Mirage builds on,
integrates, and learns from.

| Project | Role in Mirage |
|---------|--------------------|
| [Decepticon](https://github.com/BitterSecurity/Decepticon) | The agents, tools, skills, backend and terminal client that Mirage is built on. |
| [REA](https://github.com/morluto/rea) and [Ghidra](https://github.com/NationalSecurityAgency/ghidra) | Optional reverse engineering workload and evidence-backed binary analysis. [Integration details](docs/features/rea-reversing.md). |
| [Deep Agents](https://github.com/langchain-ai/deepagents) and [LangGraph](https://github.com/langchain-ai/langgraph) | Agent harness, orchestration, streaming and persistent execution state. |
| [LiteLLM](https://github.com/BerriAI/litellm) | Model gateway and provider routing. |
| [insane-search](https://github.com/fivetaku/insane-search) | Upstream engine adapted for sandbox web access. [Adaptation notice](packages/decepticon/decepticon/sandbox_web/NOTICE.md). |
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

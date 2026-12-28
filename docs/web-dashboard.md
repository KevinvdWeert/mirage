# The Mirage app and workspace

The app is a desktop window around the workspace: a local web server that shows what the agents do and starts, answers,
stops and resumes runs. The terminal client works on the same conversations, so you can use either.

**Stack**: Electron · Next.js 16 · React 19 · PostgreSQL (Prisma) · Neo4j · React Flow · Tailwind CSS v4

---

## Running it

```bash
make install              # once; run it again after moving the repository
mirage                    # open the app
mirage --browser          # use the browser instead
```

| Command | Effect |
|---|---|
| `mirage backend NAME` | Start the agents for an engagement. Refuses while a run is active, unless you add `--force` |
| `mirage engagements` | List the engagements |
| `mirage stop` | Stop everything: the workspace and the backend. Refuses while a run is active; `--force` stops that too |
| `mirage stop --workspace` | Stop only the workspace. The backend and its runs continue |
| `mirage restart` | Restart the workspace, rebuilding when the code changed. The backend and its runs continue |
| `mirage status`, `mirage logs` | Show what runs, or follow the workspace log |
| `mirage cli settings` | Print the accounts and model choice as JSON, without secrets; `--apply` stores a change, `--check` compares the Claude token with the Claude Code login |
| `mirage cli stop` | Stop the whole backend, including active runs |

The backend works on one engagement at a time. In the app, use **Mirage > Switch engagement** (Ctrl+E) or the button in
the workspace of another engagement.

**Mirage > Settings** (Ctrl+,) turns the backend on and off, sets the model choice, and manages the accounts, tokens and
API keys the agents use. It also works while the backend is off. A change takes effect when the agents are started again.

When the model provider declines a request, Mirage marks that objective as **Not tested** and goes on with the others.
The plan, the engagement overview and the Markdown export list what was not tested. Mirage does not ask again or reword
the request; ask for it in the conversation to reopen it. When it is not clear which objective was declined, or nothing
else can go on, the turn ends.

Closing the window never stops a run. The app stops the workspace server only when it started that server itself.

### How it is protected

- The server listens on 127.0.0.1 only, and refuses every change requested by another site: runs, approvals and
  engagements.
- The agent API refuses all requests from websites. To use a browser tool with it, such as LangGraph Studio, list the
  address of that tool in `MIRAGE_ALLOWED_ORIGINS` in `~/.mirage/.env`.
- The window shows the local workspace only; other links open in your browser.
- Only the app's own settings page can change accounts. It never shows a stored secret again, and secrets do not pass
  through the web server. They are stored in `~/.mirage/.env`, readable by your user only.
- Pages have no access to Node.js, the camera or the microphone.

### Memory

Every window shares one connection to a run, because the backend rebuilds the whole run in memory for each connection.
The backend may use up to 4 GB: at the limit it is killed, and the conversation falls back to its last save.

### Containers and development

`/web` in the terminal client runs the workspace in a container. Its image is only built by `make install ARGS=--all`. For development, `make web-dev`
runs the Next.js server on the host, and `make dev` the full stack with hot reload.

---

## Features

### Engagement Setup

Create an engagement with one target and authorization reference. Choose Red
for direct execution, Plan for optional Soundwave planning, or Blue for detection
and fixes. The current direct-scope form accepts:

| Type | Example |
|------|---------|
| IP range | `10.0.0.0/24` |
| Web URL | `https://app.example.com` |

### Soundwave Interview

Plan mode runs Soundwave's optional planning workflow. It prepares seven
documents alongside the operator-provisioned, read-only RoE; publication leaves
the user in Plan. Red can start directly from approved scope without this bundle.
To move from Plan to Red, review the current scope and select Red. There is no
separate Red approval marker or required Plan-bundle approval. Each mode keeps its own conversations.

The **Plan** page of an engagement lists all nine documents and what each is for. For one that is missing, **Write with
the Plan agent** opens the workspace with the request filled in. Nothing starts until you send it.

### Blue

Choose **Blue** in the workspace. Blue only reads. It turns what Red found into detection and fixes, and can watch live
traffic. **Watch live traffic** opens the sensor, which sits in front of a web service on this computer:

1. Enter the address of the service, such as `127.0.0.1:3000`, and a log folder if there is one.
2. Start the sensor. The first time, Docker downloads and builds its images.
3. Use the service through `http://127.0.0.1:18080`. The panel lists the requests and the incidents.

Fixed rules find the incidents. **Let Blue review new events by itself** also has the model look at every event, which uses
your plan. The sensor cannot see servers elsewhere. See [Blue Cell](features/blue-cell.md).

### Usage

The **Usage** page shows how much of the 5-hour and weekly limits of your Claude plan is used, the tokens per day and per
model, and the tokens per engagement and agent. Claude reports the limits with every answer; the model gateway keeps the
last values, and only those, in `~/.mirage/usage`. They appear after the first answer. The totals per day include Blue; the
totals per engagement do not.

### Graph

The **Graph** page of an engagement draws the test from left to right: the target, the hosts in scope, what was tried and
what was found. A line between a host and a test means that the plan or a finding names that host. What agents stored in
the knowledge graph is added when there is any. Point at an item to follow its lines, click it for details, and drag or
scroll to move around.

### Execution Streaming

Once an engagement is running, the dashboard streams all agent events via Server-Sent Events (SSE) from LangGraph. You see tool calls, agent outputs, and objective status updates as they happen.

### Findings Viewer

Parses reports from `workspace/findings/` that are named `FIND-NNN.md` or marked `document_type: finding`, and presents them in a structured view:
- Severity filter (CRITICAL / HIGH / MEDIUM / LOW / INFO)
- Per-finding detail: description, evidence, CVSS, CWE, MITRE technique
- Remediation recommendation

### OPPLAN Tracker

Per-objective progress board:
- Status badges: `pending` / `in-progress` / `completed` / `blocked` / `cancelled`
- MITRE ATT&CK technique IDs per objective
- OPSEC level indicator
- Dependency graph (which objectives must complete before this one starts)

The list and the graph follow the order of the work. Point at an objective to see what it waits for and what waits for
it. In the graph, the arrow keys follow the lines and Enter opens an objective. Zoom with the buttons or Ctrl+scroll, and
drag to move around.

An objective shows how long the agents worked on it and links to its findings. Silence of more than 30 minutes does not
count as work, so a stopped run does not add time. Times are recorded from the first run after this version was installed.

### Search

Ctrl+F searches the objectives, findings, files, specialists, conversations and messages of the open workspace. Use the
arrow keys and Enter to open a result.

### Report

**Report as PDF** in Findings makes a document with the summary, scope, work performed, work that was not tested, and
findings. The desktop app asks where to save it; a browser opens it as a page to print. Times in the report are rounded to
whole hours. Quoted evidence in findings is not changed. **Export as Markdown** gives the plan and findings as text.

### When a run stops

The conversation says why a run stopped on an error. The model gets 10 minutes for one answer. To allow more, raise
`MIRAGE_LLM__TIMEOUT` in `~/.mirage/.env` and `router_settings.timeout` in `config/litellm.yaml`.

---

## Database

The dashboard uses PostgreSQL with Prisma ORM.

**Run migrations** (after `git pull` with schema changes):
```bash
make web-migrate
```

**Regenerate Prisma client** (after editing `prisma/schema.prisma`):
```bash
cd clients/web && npx prisma generate
```
Or run `make web-build` to regenerate the client and build the dashboard in one step.

Schema is at `clients/web/prisma/schema.prisma`. Key model: `Engagement`.

---

## API Routes

The dashboard exposes Next.js App Router API routes under `clients/web/src/app/api/`. These proxy requests to LangGraph and serve as the backend for the React frontend. They are not a public API — the surface area may change between versions.

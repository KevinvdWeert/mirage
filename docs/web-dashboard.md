# The Mirage app and workspace

The app is a desktop window around the workspace: a local web server that shows what the agents do and starts, answers,
stops and resumes runs. The terminal client works on the same conversations, so you can use either.

**Stack**: Electron · Next.js 16 · React 19 · PostgreSQL (Prisma) · Neo4j · React Flow · Tailwind CSS v4

---

## Running it

```bash
make install-desktop      # once; run it again after moving the repository
mirage                    # open the app
mirage --browser          # use the browser instead
```

| Command | Effect |
|---|---|
| `mirage backend NAME` | Start the agents for an engagement. Refuses while a run is active, unless you add `--force` |
| `mirage engagements` | List the engagements |
| `mirage stop` | Stop the workspace. The backend and its runs continue |
| `mirage restart` | Stop and start again, rebuilding when the code changed |
| `mirage status`, `mirage logs` | Show what runs, or follow the workspace log |
| `mirage cli stop` | Stop the whole backend, including active runs |

The backend works on one engagement at a time. In the app, use **Mirage > Switch engagement** (Ctrl+E) or the button in
the workspace of another engagement.

Closing the window never stops a run. The app stops the workspace server only when it started that server itself.

### How it is protected

- The server listens on 127.0.0.1 only, and refuses to start runs for requests from another site.
- The window shows the local workspace only; other links open in your browser.
- Pages have no access to Node.js, the camera or the microphone.

### Memory

Every window shares one connection to a run, because the backend rebuilds the whole run in memory for each connection.
`mirage backend` also raises the limit of the backend from 2 GB to 4 GB: at the limit it is killed, and the
conversation falls back to its last save.

### Containers and development

The upstream image still offers the dashboard from the terminal client with `/web`. For development, `make web-dev`
runs the Next.js server on the host, and `make dev` the full stack with hot reload.

---

## Features

### Engagement Setup

Create an engagement with one target and authorization reference. Choose Red
for direct execution, Plan for optional Soundwave planning, or Blue for local
sensor investigation in the terminal client; the workspace shows Blue conversations but does not start them. The current direct-scope form accepts:

| Type | Example |
|------|---------|
| IP range | `10.0.0.0/24` |
| Web URL | `https://app.example.com` |

### Soundwave Interview

Plan mode runs Soundwave's optional planning workflow. It prepares seven
documents alongside the operator-provisioned, read-only RoE; publication leaves
the user in Plan. Red can start directly from approved scope without this bundle.
To move from Plan to Red, review the current scope and select Red. There is no
separate Red approval marker or required Plan-bundle approval. Blue mode checks the local sensor before opening its
defensive agent. Each mode keeps its own terminal session and LangGraph thread.

### Execution Streaming

Once an engagement is running, the dashboard streams all agent events via Server-Sent Events (SSE) from LangGraph. You see tool calls, agent outputs, and objective status updates as they happen.

### Findings Viewer

Parses reports from `workspace/findings/` that are named `FIND-NNN.md` or marked `document_type: finding`, and presents them in a structured view:
- Severity filter (CRITICAL / HIGH / MEDIUM / LOW / INFO)
- Per-finding detail: description, evidence, CVSS, CWE, MITRE technique
- Remediation recommendation

### Attack Graph Canvas

Interactive visualization of the Neo4j knowledge graph:
- Pan and zoom
- Click any node for full property detail
- Color-coded by node type (Host, Service, Vulnerability, Credential)
- Live — updates as the agent adds nodes and edges

Powered by [React Flow](https://reactflow.dev/) with `d3-force` for graph layout.

### OPPLAN Tracker

Per-objective progress board:
- Status badges: `pending` / `in-progress` / `completed` / `blocked` / `cancelled`
- MITRE ATT&CK technique IDs per objective
- OPSEC level indicator
- Dependency graph (which objectives must complete before this one starts)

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

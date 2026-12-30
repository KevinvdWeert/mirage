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
| `mirage remote` | Control runs from a phone; see [Remote control](#remote-control) |
| `mirage cli stop` | Stop the whole backend, including active runs |

The backend works on one engagement at a time. In the app, use **Mirage > Switch engagement** (Ctrl+E) or the button in
the workspace of another engagement.

**Mirage > Settings** (Ctrl+,) turns the backend on and off, sets the model choice, and manages the accounts, tokens and
API keys the agents use. It also works while the backend is off. A change takes effect when the agents are started again.

When the model provider declines a request, Mirage marks that objective as **Not tested** and goes on with the others.
The plan, the engagement overview and the Markdown export list what was not tested. Mirage does not ask again or reword
the request; ask for it in the conversation to reopen it. When it is not clear which objective was declined, or nothing
else can go on, the turn ends.

Closing the window never stops a run. The app stops the workspace server only when it started that server itself and remote
control is off.

### How it is protected

- The server listens on 127.0.0.1 only, and refuses every change requested by another site: runs, approvals and
  engagements.
- The agent API refuses all requests from websites. To use a browser tool with it, such as LangGraph Studio, list the
  address of that tool in `MIRAGE_ALLOWED_ORIGINS` in `~/.mirage/.env`.
- The window shows the local workspace only; other links open in your browser.
- Only the app's own settings page can change accounts. It never shows a stored secret again, and secrets do not pass
  through the web server. They are stored in `~/.mirage/.env`, readable by your user only.
- Pages have no access to Node.js, the camera or the microphone.

### Remote control

> In development. On one iPhone, sending an instruction, answering a question, allowing an action and stopping a run worked against a stand-in. Denying an action, resuming a run and the passkey have not been tried on a real phone yet.

A small separate service, the gateway, stands between a phone and the workspace. It is off by default. Turn it on under
**Mirage > Settings > Phone**, or with the command. While it is off, nothing listens on its port.

| Command | Effect |
|---|---|
| `mirage remote on`, `off` | Turn it on, also after the next login, or off. Paired phones stay paired |
| `mirage remote status` | Show the address and the paired phones |
| `mirage remote address URL` | Set the address that phones open, such as `https://NAME.TAILNET.ts.net` |
| `mirage remote pair` | Show a QR code and a one-time code, and ask whether to allow the phone |
| `mirage remote confirm NAME`, `refuse NAME` | Answer for a waiting phone |
| `mirage remote remove NAME` | Remove a phone. Its open connection closes at once |
| `mirage remote log` | Show what phones did and when, without the content |

- A phone can read engagements, conversations, the plan, findings and usage. It can send an instruction in an existing
  conversation, answer a question, allow or deny an approval, allow everything for the rest of a run, and stop or resume a run.
- It cannot create engagements or conversations, change the scope, settings or accounts, start the Blue sensor, browse files,
  export, or change the arguments of an action. The gateway has no request for these.
- The code works once, for 2 minutes and 5 attempts. After that you still have to allow the phone by name on the computer.
- A phone that is not used for 30 days has to be paired again.
- The gateway listens on 127.0.0.1:3100 and answers only to the address you set. A network address or a Tailscale name never
  counts as a login.
- Its files are in `~/.local/state/mirage-remote`, readable by your user only. They hold hashes, not the sessions themselves.
- When the connection drops while an instruction is sent, it is never sent a second time. If it is not certain that it
  arrived, the phone says so.
- An answer or decision counts only for the question or request on the screen. When another one is open by now, the phone shows
  that one instead.
- While remote control is on, the workspace keeps running when you close the app. It is started with remote control, also after
  a login, and again after a crash. `mirage stop` still stops it. After turning remote control off it runs until you stop it.
- The computer does not go to sleep during a run, or while a question waits for your answer, for at most 8 hours. On mains power
  that also holds with the lid closed. On battery, closing the lid still puts a laptop to sleep, and below 10% nothing is held.
- On a server without a desktop, run `loginctl enable-linger` once, so the service also runs while you are not logged in.

#### Connect a phone with Tailscale

[Tailscale](https://tailscale.com) is a private network between your own devices. Do these steps once, in this order:

1. Keep containers and the Tailscale network apart. Tailscale accepts traffic of Docker containers by default, so without this
   the agents could reach your phone. The guard is tested in a simulated network:
   `sudo scripts/tailnet-guard.sh install`.
2. [Install Tailscale](https://tailscale.com/docs/install/linux) on the computer.
3. Log in with a neutral name for the computer, because the certificate in step 4 makes this name public:
   `sudo tailscale up --hostname=desk --accept-dns=false`. The second option leaves the DNS settings of the computer and its
   containers as they are.
4. Turn on **MagicDNS** and **HTTPS Certificates** on the [DNS page](https://console.tailscale.com/admin/dns) of Tailscale.
5. Install the Tailscale app on the phone and log in with the same account.
6. Share the gateway, and nothing else: `sudo tailscale serve --bg 3100`. It shows the address, such as
   `https://desk.tail1234.ts.net`. Never use `tailscale funnel`, which opens it to the whole internet.
7. Run `mirage remote address` with that address, then `mirage remote on` and `mirage remote pair`.

If the phone says that it cannot find the server, it does not ask Tailscale for the name. Turn Tailscale off and on in the app.
If that does not help, add a nameserver on the DNS page of Tailscale and turn on **Override DNS servers**. The phone then uses
that nameserver for everything while Tailscale is on. On the computer itself the address does not work with
`--accept-dns=false`; use `http://localhost:3000` there.

With the guard on, devices in your Tailscale network reach only port 443 of the computer. Tailscale does not start when the
guard cannot be loaded. To undo everything: `mirage remote off`, `sudo tailscale serve reset`, and
`sudo scripts/tailnet-guard.sh remove`.

#### On the phone

The phone opens the address and ends with `/m`. On an iPhone, first add it to the home screen, open it there and enter the code
in that app: it does not share its login with Safari. If the app leaves a bar empty at the bottom or blurs the name at the top
after an update, remove it from the home screen, add it again and pair it again.

- **Home** shows the findings by severity, the progress of the plan, the usage limits and your other engagements.
- **Home**, **Chat**, **Plan** and **Findings** are at the bottom. The name at the top opens the conversations, engagements and usage.
- The top always shows whether the agent works, and **Stop**, which asks once more.
- While the agent works you can write your next messages. They wait on the computer, and go out together when the run ends or you
  stop it, also with the phone locked. Until then you can change or delete them. They stay when the run stopped by an error or asks
  a question, and after more than a day. A message is sent once; when that is not certain, the phone says so and does not repeat it.
- A question or an approval covers the rest until you answer it or put it aside to read the conversation first.
- The latest messages load first, and the output of a step only when you open it.
- Without a connection the page says from when its content is. It reloads by itself when the connection or the app comes back.
- The phone stores no conversations, findings or other answers. They are gone when the app closes. Waiting messages are in
  `~/.mirage/remote` on the computer, readable only by you, until they are sent, deleted or their phone is removed.

Turn on notifications under the name at the top. You get one when the agent needs an approval, asks a question, finishes, or stops
on an error, each once, also with every window closed. A run that somebody stopped gives none. The text is general and never names
an engagement, target or finding. Notifications go through the push service of the phone (Apple, Google or Mozilla), encrypted so
that this service cannot read them. It does see when one is sent, and the internet address of the computer.

Add a passkey in the same place. Sending an instruction, answering a question, resuming a run and allowing an action, or
everything in a run, then need your face or fingerprint when the last check was over 15 minutes ago, or when the gateway was started again since. **Stop** and
**Deny** never need it. A phone keeps its passkey until you remove the phone on the computer. If you lose the passkey, remove the
phone there and pair it again.

### Risky actions

Turn on **Ask me before risky actions** in the desktop settings and restart the agents. An agent then waits for your yes in
the workspace or on your phone before it steals credentials, deletes or encrypts data, or makes an implant. Without an answer within 30 minutes
the answer is no, and the agent goes on with other work. The terminal client and the workspace in a container (`/web`) do not
show these requests: the container runs as another user, which cannot open the folder with the decisions.

On the phone you can also turn on **Allow everything in this run**, on Home or below a request. The agents, also the specialists,
then stop asking until that run ends or you tap **Ask again**. A question of the agent does not end the run; stopping it does, so
a resumed run asks again. With **Ask me before risky actions** off there is nothing to switch, so Home says that everything is
allowed. The scope still counts. What was allowed this way stays on record in `~/.mirage/approvals`.

The agents recognise such an action by its place in the plan and by well-known commands, so an unusual command can go through
without a question. A risky step can ask twice: once for the step, and once for the command. See
[HITL Approval](security/hitl-approval.md).

### Memory

Every window shares one connection to a run, because the backend rebuilds the whole run in memory for each connection.
The backend may use up to 4 GB: at the limit it is killed, and the conversation falls back to its last save.

### Containers and development

`/web` in the terminal client runs the workspace in a container. Its image is only built by `make install ARGS=--all`. For development, `make web-dev`
runs the Next.js server on the host, and `make dev` the full stack with hot reload.

---

## Features

### Engagement Setup

Create an engagement with one target and the details of your permission: the client, the authorization reference, the start
and end date, and optional testing hours. They are saved in `plan/roe.json`, which the agents can read but not change. Mirage
refuses actions outside the dates; the hours are only for the agents to read. Choose Red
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

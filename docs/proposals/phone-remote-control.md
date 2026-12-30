# Proposal: control Mirage from a phone

**Status**: in development since 2026-12-29. Everything is built. On one iPhone, sending an instruction, answering a question, allowing an action and stopping a run worked against a stand-in.
Denying an action, resuming a run and the passkey have not been tried on a real phone yet.
The design below was decided on
2026-12-29 and replaces the first idea of 2026-12-28.

## Goal

Follow and steer a run from a phone while a computer at home or a VPS does the work: read the conversation, answer a question,
approve or refuse an action, and stop or resume a run. Get a notification when the agent needs something.

Not a goal: running agents or keeping engagement data on the phone, or creating engagements and changing scope there.

## What already helps

- The workspace is a web app and all actions go through its server, so a phone can use the same pages.
- A run belongs to the backend, not to a window. Closing the phone browser does not stop it.
- All windows share one connection per run, so a phone hardly adds load to the backend.

## Design

Phone -> Tailscale Serve (HTTPS) -> gateway on 127.0.0.1:3100 -> workspace on 127.0.0.1:3000

1. **A separate gateway** in `clients/remote`, with its own systemd user service, off by default. Only its port is ever
   shared. The ports of the workspace, agents, model gateway and databases stay local. No Tailscale Funnel, no router port.
2. **Refuse by default.** The gateway has its own narrow API. It builds each request to the workspace itself from checked
   fields, and builds each answer field by field. It never passes on a path, header or body of the phone.
3. **The phone pages** are part of the workspace app under `/m`. The gateway passes on only that page and its static files.
4. **Tailscale is an extra layer, not the login.** A network address or Tailscale header never proves who is asking.
5. **No desktop needed.** Everything the desktop settings do for remote control also works with `mirage remote`.

### Pairing and sessions

The desktop shows a QR code with the address and a one-time code: 8 characters, 2 minutes, 5 attempts. An app on the home
screen of an iPhone may not share cookies with Safari, so the code is entered in the app and not carried by the QR code. The
phone gets access after a yes on the computer. The session is a `__Host-` cookie that expires after 30 days without use. Only
its hash is stored. Removing a phone closes its live connections.

### Sending once

Every write has an id that the gateway saves before it sends and completes after the answer. A repeated id gets the first
answer. When the answer was lost, the gateway does not send again but says that the result is not certain. An answer names its
question and a decision names its request; both are refused when that is no longer the one that is open.

### Phone page

The app opens on Home: the switch for this run, the findings by severity with the three worst (the newest first when equal), the progress of the plan, the usage
limits and the other engagements. A notification opens the chat it is about.

The page is one shell without data, so an unpaired phone learns nothing from it. All data comes from the gateway afterwards. The
gateway allows the inline scripts of that shell by their hash and no others. The service worker stores nothing at all: it
shows notifications, and a clear page when the computer is out of reach.

The live stream can die without a sign on a mobile network. A small request every 5 seconds proves that the connection works,
and brings approvals. When it fails, the page says how old its content is. In the background the page asks nothing.

New buttons for a question or approval work after a short moment, so a tap meant for something else cannot answer them.

### Waiting messages

The agents take one instruction at a time. What a phone sends during a run is kept by the gateway in `queue.json`, readable only by
the user, and goes out as one instruction when the run ends. The gateway saves that it is sending before it sends, so after a crash
or an uncertain answer the message stays with a warning and is not repeated. Writing one needs the same passkey check as sending;
taking one back does not start anything. A removed or expired phone loses its waiting messages.

### Notifications

The gateway looks at the engagement that the agents work on every 10 seconds, or 30 without a run. The workspace says how the last
run of a conversation ended. The gateway keeps the ids of what it told in a file, so a restart repeats nothing, and a run that
ended while the gateway was off is still told for an hour. It saves an event before sending it: a crash at that moment loses one
notification rather than sending it twice. Without internet it tries again for an hour.

The message holds the kind of event and ids, encrypted for the phone (RFC 8291), written with the cryptography of Node.js instead of
a package. The service worker holds the words. The phone chooses the address that the gateway calls, so only the push services
of Google, Apple and Mozilla are accepted.

### Passkey

A passkey protects against someone who holds the unlocked phone. The phone signs a challenge of the gateway after a look at a face
or finger. The gateway checks the signature, the address, and that the phone knew its owner, with the cryptography of Node.js. A
challenge works once and for 5 minutes. The time of the last check is only in memory, so a restart asks again.

An answer to a question also needs the check, because it is free text for the agent. A second passkey is refused, or a thief could
replace the first. A repeat of something that was already sent needs no check, so a lost answer never leads to sending twice.

### Approvals

Requests and decisions are files in `~/.mirage/approvals`. The sandbox, where the commands of the agent run, does not have them. The
agent process sees the decisions read-only, so only the operator can make one. An action that nobody can be asked about is refused.

The rules are the steps of the plan with a risky technique, a few tools, and patterns for well-known commands. They are a stop for
an agent that means well, not a boundary. An agent that hides a command in a script is not noticed.

A phone can allow everything for the rest of one run. The workspace writes the id of the run in the file with the decisions, and
only for the run that is on now. Specialists inherit that id from the coordinator, and the next run has another one, so nothing has
to be cleaned up. An answer to a question starts a new run in the backend; the workspace passes the switch on to that one only.
Turning it on needs the passkey check, turning it off does not. The phone shows it above every screen as long as it is on.

### Staying available

The gateway holds a systemd lock against sleep during a run and releases it when the run ends. An open question counts as a run for
8 hours, because a sleeping computer cannot take the answer. On mains power the lock covers the lid too. The lock belongs to the
gateway process, so it ends with it. A system without this lock, such as a VPS, works the same otherwise.

The gateway starts the workspace when it starts itself, and again when it failed. One that was stopped by hand stays off.

## Where Mirage runs

A VPS is available. It can be used in two ways:

| | Mirage at home | Mirage on the VPS | VPS only as relay |
| --- | --- | --- | --- |
| Computer at home must stay on | Yes | No | Yes |
| Findings and provider logins are stored | At home | At the hosting provider | At home |
| Scans come from | The home address | The VPS address | The home address |
| Extra work | None | Desktop app must connect to a remote Mirage; backups | Manage the relay |

**Preference: Mirage on the VPS**, if it meets these conditions. Otherwise keep it at home; a relay adds little over
a private network such as Tailscale.

- At least 8 GB of memory, preferably 16 GB, and 40 GB of free disk space as a starting point.
- The hosting provider allows security testing from its network. Many forbid scans without permission.
- The VPS is not itself in scope of an engagement and hosts nothing else that matters.
- The rules of engagement of each target allow the VPS address. Targets inside a home or office network are not
  reachable from it without a tunnel.

The private network, login, pairing and phone rights stay necessary on a VPS. Mirage keeps listening on 127.0.0.1
there too, and the firewall allows no public access to it. Encrypt the backups, as they contain findings.

For now Mirage stays at home. The gateway and phone page need nothing that ties them to a desktop.

## Order of work

1. Built: gateway, pairing, sessions and phone rights, with tests.
2. Built: phone page.
3. Built: notifications, keeping the computer awake, and a workspace that keeps running.
4. Built: the setting "Ask me before risky actions", and a passkey for sending, answering, resuming and allowing.
5. Built: the steps for Tailscale, and a guard that keeps containers off the Tailscale network. Still to do: a test on a real
   phone.

No phone is connected and Tailscale Serve does not run before steps 1 to 4 are finished. Moving Mirage to the VPS comes later.

## Done when

- A phone on mobile data can follow a run, answer a question, approve an action and stop the run.
- A device that is not paired gets nothing, and a removed phone loses access at once.
- A phone session cannot create an engagement or change scope, also not by calling the server directly.
- Tests use a stand-in backend, never a live run.

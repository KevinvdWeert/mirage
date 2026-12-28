# Proposal: control Mirage from a phone

**Status**: idea, not started. Recorded on 2026-12-28.

## Goal

Follow and steer a run from a phone while a computer at home or a VPS does the work: read the conversation, answer a question,
approve or refuse an action, and stop or resume a run. Get a notification when the agent needs something.

Not a goal: running agents or keeping engagement data on the phone, or creating engagements and changing scope there.

## What already helps

- The workspace is a web app and all actions go through its server, so a phone can use the same pages.
- A run belongs to the backend, not to a window. Closing the phone browser does not stop it.
- All windows share one connection per run, so a phone hardly adds load to the backend.

## What blocks it today

| Today | Needed |
| --- | --- |
| The server listens on 127.0.0.1 only | A private route from the phone to the computer |
| There is no login: `requireAuth()` accepts every request as the local user | A real login, with a session per device that can be revoked |
| `assertWriteRequest()` checks the origin only when a run is started or stopped | The same check on every write: approvals and creating, changing or deleting engagements lack it |
| Notifications come from the open app window | Push notifications that arrive when nothing is open |
| Pages were checked down to 600 px wide | A layout for about 390 px, with the plan and terminal behind tabs |
| The computer may sleep | A setting that keeps it awake while a run is active |

## Proposed approach

1. **Private network, not the public internet.** Put the phone and computer in one private network, for example with
   Tailscale, and let it forward HTTPS to the server on 127.0.0.1. The server keeps listening on 127.0.0.1. Never open
   a port on the router: whoever reaches this page can direct offensive tools and read findings.
2. **Pairing.** The desktop app shows a one-time QR code that expires quickly. The phone receives a session in a secure
   cookie. The app lists paired phones and can remove each one.
3. **Limited rights.** A phone may read, answer, approve, stop and resume. The server refuses everything else for a
   phone session; hiding buttons is not enough.
4. **Installable web app.** Add a manifest and web push instead of building a native app. Push needs HTTPS. The message
   says only that Mirage needs attention, without target names or findings, because it passes through an outside
   service.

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

The steps below are the same for each option, so the choice can wait until step 3.

## Order of work

1. Add the origin check to all writes. This is useful without a phone too.
2. Add the login, pairing and phone rights, with tests for refused requests.
3. Choose where Mirage runs. Add the private network route, with the phone's address in `WEB_ALLOWED_ORIGINS`.
4. Make the workspace fit a phone screen.
5. Add push notifications, and the keep-awake setting when Mirage runs at home.
6. For the VPS: let the desktop app connect to a remote Mirage, move the data over and set up backups.

Do not start step 3 before steps 1 and 2 are finished.

## Open questions

- How much memory and disk space does the VPS have, what else runs on it, and what does the provider allow?
- iPhone, Android or both? On an iPhone, web push works only after the page is added to the home screen.
- Is Tailscale acceptable, or should it be a self-hosted WireGuard network?
- Should approving a risky action on the phone ask for a fingerprint or face check (a passkey)?
- Should Mirage be reachable all the time, or only while a run is active?

## Done when

- A phone on mobile data can follow a run, answer a question, approve an action and stop the run.
- A device that is not paired gets nothing, and a removed phone loses access at once.
- A phone session cannot create an engagement or change scope, also not by calling the server directly.
- Tests use a stand-in backend, never a live run.

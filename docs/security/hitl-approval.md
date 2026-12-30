# HITL Approval

> The human-in-the-loop checkpoint that pauses high-impact tool calls
> until the operator approves, denies, or redirects them.

## TL;DR

Autonomous execution on real client infrastructure cannot be
all-or-nothing. Some actions — credential dumping, C2 implant
deployment, pushing detection rules to a production SIEM, destructive
operations — need a human stop-the-line gate. `HITLApprovalMiddleware`
intercepts tool calls that match a declarative policy, pauses the run,
and applies the operator's decision.

It is **opt-in and off by default**. Turn on **Ask me before risky actions**
in the desktop settings, or set `MIRAGE_HITL__ENABLED=true` in
`~/.mirage/.env`, and restart the agents. The slot factory returns nothing
unless `MIRAGE_HITL__ENABLED` is truthy, so default engagements never
freeze waiting on a human.

Source of record:
[`middleware/hitl.py`](../../packages/mirage/mirage/middleware/hitl.py)
(middleware, policy, transports) and
[`agents/middleware_slots.py`](../../packages/mirage/mirage/agents/middleware_slots.py)
(the opt-in slot factory).

## Enabling it

`MIRAGE_HITL__ENABLED` controls the slot. Any value other than the
falsy set — `""`, `0`, `false`, `no`, `off` (case-insensitive) — enables
the gate. When enabled, the factory builds the middleware with
`DEFAULT_HIGH_IMPACT_POLICY`, `transport=None`, and the agent's role as
`agent_name`.

With `transport=None`, the middleware resolves a transport **per
request** from the engagement of the run: `MIRAGE_RUNTIME_ENGAGEMENT` when
the launcher set it, otherwise `state["engagement_name"]`. The resolved
transport is a [`FileBackedApprovalTransport`](#transports) with
`requests/<engagement>.jsonl` and `decisions/<engagement>.jsonl` in
`MIRAGE_APPROVALS_DIR` (default `~/.mirage/approvals`), a contract shared
with the web dashboard. Per-request resolution matters because the standard
graphs are built once at import, but a long-lived server serves many
engagements.

These files are outside the workspace on purpose. The commands of the agent
run in the sandbox, which can write in the workspace but does not have this
folder. The agent process itself gets `decisions` mounted read-only. So an
agent cannot approve its own action.

If the engagement is not known or the request cannot be written, the action
is refused.

## Policy rules

A policy is a list of `ApprovalPolicyRule`. Each rule MUST set
`technique_tag` and/or `tool_pattern` (at least one):

| Field | Default | Meaning |
|-------|---------|---------|
| `technique_tag` | `None` | ATT&CK technique id (e.g. `T1003`); matched against the `mitre` tags of the plan step that `task` hands out. Also matches sub-techniques such as `T1003.001`. |
| `tool_pattern` | `None` | Regex matched against the tool name with `re.search`. |
| `args_pattern` | `None` | With `tool_pattern`: a regex that one of the text arguments must match too. |
| `timeout_seconds` | `1800.0` | How long to wait for an operator decision. |
| `default_on_timeout` | `"deny"` | Action applied when no decision arrives in time. |
| `reason` | `""` | Human-readable justification surfaced in the request. |

The first rule that matches applies. A tool call that matches no rule passes
straight through.

## The default policy

`DEFAULT_HIGH_IMPACT_POLICY` ships these rules:

| Match | Why |
|-------|-----|
| plan step `T1003` (OS Credential Dumping) | Steals credentials. |
| plan step `T1486` (Data Encrypted for Impact) | Encrypts data. |
| plan step `T1485` (Data Destruction) | Destroys data. |
| `bash` with a known credential tool, such as `secretsdump`, `mimikatz` or `nxc … --ntds` | Steals credentials. |
| `bash` with a known destructive command, such as `mkfs`, `vssadmin delete`, `rm -rf /` or `DROP TABLE` | Deletes or overwrites data. |
| `bash` with `msfvenom` or the `generate` command of Sliver | Makes an implant. |
| tool `havoc_generate_payload`, `havoc_task_agent` | Makes an implant, or gives a command to one. |
| tool `sigma_to_*`, `yara_to_*` | Changes the detection rules of a live system. |

Every rule waits 30 minutes, and no answer is a no.

**Limits.** The rules for `bash` recognise well-known commands by their text.
A command inside a script, an unusual tool or a renamed file is not
recognised. Treat this as a stop for an agent that means well, not as a
boundary; the scope and the sandbox are the boundaries. A risky step can ask
twice: when the coordinator hands out the step, and when a specialist runs a
known command.

## Approval flow

On a matching tool call the middleware:

1. **Builds** an `ApprovalRequest` — `request_id` (UUID), engagement and
   agent names, tool name, the tool args with secret keys redacted to
   `***REDACTED***` and recognisable secrets in text replaced too, the matched rule, and a reason.
2. **Submits** it via `transport.submit(request)`.
3. **Waits** with `transport.wait_for_decision(request_id, timeout)` up to
   the rule's `timeout_seconds`.
4. **Applies** the decision:
   - `allow` → pass through to the inner handler.
   - `deny` → return an error `ToolMessage`, linked to the call, that explains
     the denial and tells the agent not to try another way.
   - `redirect` → run the operator-supplied `redirect_args` instead.
   - no response within the timeout → fall back to the rule's
     `default_on_timeout` (deny in every default rule).

The operator can also allow everything for the rest of one run, on the phone.
The decisions file then gets an `approval_run` record with the `run_id` and
`allow: true`; `allow: false` ends it early. Every request carries the
`run_id` of the coordinator, also when a specialist makes it. A request of
such a run is written down, allowed and closed at once, so there is a record
of it. A `deny` for one request wins. The next run has another id and asks
again.

When the run stops while it waits, the middleware withdraws the request, so
nobody is asked about it any more. The workspace and the phone show requests;
the terminal client and the workspace in a container do not.

Secret redaction covers keys such as `password`, `token`, `api_key`,
`private_key`, `authorization`, `credentials`, `session`, and `cookie`.

### Stack ordering

HITL sits **above** the RoE gate so RoE refusals still fire after
operator approval — operator approval cannot override RoE. This is
defense in depth: see [RoE Machine Enforcement](./roe-machine-enforcement.md).

## Transports

The middleware does not hardcode any event-log format; it talks to an
`ApprovalTransport` (a `submit` + `wait_for_decision` protocol).

- **`InProcessApprovalTransport`** — in-memory queue for tests and
  single-process UIs. Operator code calls `provide_decision` to unblock a
  pending request.
- **`FileBackedApprovalTransport`** — append-only JSONL queue. Writes
  `approval_request` and `approval_closed` records to the requests file and
  tails the decisions file for matching `approval_decision` records keyed by
  `request_id`. This is the transport resolved per engagement.

## See also

- [Security Controls](./security-controls.md) — the runtime-guard
  knob/default table, including `MIRAGE_HITL__ENABLED`.
- [RoE Machine Enforcement](./roe-machine-enforcement.md) — the gate
  below HITL; operator approval cannot override an RoE refusal.
- [Audit Ledger](./audit-ledger.md) — the append-only record of RoE
  decisions.
- [Threat Model](./mirage-threat-model.md) — HITL as the
  operator-approval control.

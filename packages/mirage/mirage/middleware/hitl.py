"""HITLApprovalMiddleware — human-in-the-loop checkpoint approval for high-impact tool calls.

Autonomous execution on real client infrastructure cannot be all-or-nothing.
Some actions need a human stop-the-line gate:

- Deploying a C2 implant on production.
- Dumping credentials from a domain controller.
- Lateral move into PCI / HIPAA scope.
- Pushing a SIEM detection rule that could mute real alerts.
- Any action whose blast radius exceeds the operator's stated risk tolerance.

This middleware intercepts tool calls whose names or arguments match a
configurable policy and pauses the run until the operator approves,
denies, or redirects the action via a pluggable transport.

Transport abstraction
---------------------
The middleware does NOT hardcode any specific event-log format. PR #303
(events.jsonl) and any future operator-UI bridge plug in via the
:class:`ApprovalTransport` protocol: the middleware emits an
:class:`ApprovalRequest`, awaits a :class:`ApprovalDecision`, and applies
it. The default :class:`InProcessApprovalTransport` is useful for unit
tests; the file-backed :class:`FileBackedApprovalTransport` reads/writes
a JSONL queue compatible with the eventual #303 wire format. That queue is
outside the workspace: the agent's own commands can write there, so it must
not hold the decisions about those commands.

Policy
------
A rule matches one of three things:

- A plan step tagged with a risky ATT&CK technique, when the coordinator hands
  it out with ``task``. Only the coordinator holds the plan.
- The name of a tool.
- A tool together with a pattern in its arguments, for risky commands in
  ``bash``. This recognises well-known commands. It is a stop-and-ask for an
  agent that means well, not a boundary against one that hides what it does.

Resolution
----------
On a matching tool call, the middleware:
1. Builds an :class:`ApprovalRequest` describing the tool, args (with
   secret-redaction), engagement scope, and matched policy.
2. Calls ``transport.submit(request)`` to publish it to the operator UI.
3. Polls ``transport.wait_for_decision(request.id, timeout)`` up to the
   policy-configured timeout.
4. Applies the decision:
   - ``allow``: pass through to the inner handler.
   - ``deny``: return a structured ToolMessage explaining the denial.
   - ``redirect``: pass through the operator-supplied replacement args.
   - ``timeout`` (no response): default to ``deny`` for safety.

An action that nobody can be asked about, for example because the queue cannot
be written, is refused too.

The operator can also allow everything for the rest of one run. That is an
``approval_run`` line with the id of the run in the file with the decisions.
Such an action is still written down as a request, and closed at once. The next
run has another id, so it asks again.

Stack ordering
--------------
Place above SafeCommand so RoE refusals still fire after operator
approval (operator approval cannot override RoE — defense in depth)::

    HITLApproval -> SafeCommand -> PromptInjectionShield -> <skill layer>
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol, runtime_checkable

from langchain.agents.middleware import AgentMiddleware
from langchain_core.messages import ToolMessage
from langgraph.types import Command
from typing_extensions import override

from mirage.middleware.roe import _redact_secrets
from mirage_core.utils.engagement_scope import is_valid_engagement_label

log = logging.getLogger(__name__)

APPROVAL_SECONDS = 1800.0
"""Long enough to notice a phone, open it and read the request."""


@dataclass
class ApprovalPolicyRule:
    """Single approval rule. Either ``technique_tag`` or ``tool_pattern`` MUST be set."""

    technique_tag: str | None = None
    """An ATT&CK technique; also matches its sub-techniques."""
    tool_pattern: str | None = None
    args_pattern: str | None = None
    """With ``tool_pattern``: one of the arguments must match this too."""
    timeout_seconds: float = APPROVAL_SECONDS
    default_on_timeout: str = "deny"
    reason: str = ""


@dataclass
class ApprovalRequest:
    """A pending approval emitted to the operator UI."""

    request_id: str
    engagement_name: str
    agent_name: str
    tool_name: str
    tool_args_redacted: dict[str, Any]
    matched_rule: ApprovalPolicyRule
    reason: str
    created_at: float
    metadata: dict[str, Any] = field(default_factory=dict)
    run_id: str | None = None
    """The run of the coordinator, also for a request of one of its specialists."""

    def to_jsonl(self) -> str:
        return json.dumps(
            {
                "kind": "approval_request",
                "request_id": self.request_id,
                "engagement_name": self.engagement_name,
                "agent_name": self.agent_name,
                "tool_name": self.tool_name,
                "tool_args_redacted": self.tool_args_redacted,
                "matched_rule": {
                    "technique_tag": self.matched_rule.technique_tag,
                    "tool_pattern": self.matched_rule.tool_pattern,
                    "timeout_seconds": self.matched_rule.timeout_seconds,
                    "default_on_timeout": self.matched_rule.default_on_timeout,
                },
                "reason": self.reason,
                "created_at": self.created_at,
                "run_id": self.run_id,
                "metadata": self.metadata,
            },
            default=str,
        )


@dataclass
class ApprovalDecision:
    """Operator response: allow / deny / redirect."""

    request_id: str
    action: str
    operator_note: str = ""
    redirect_args: dict[str, Any] | None = None
    decided_at: float = 0.0


@runtime_checkable
class ApprovalTransport(Protocol):
    """Transport contract for shuttling approvals between agent runtime and operator UI.

    PR #303 events.jsonl + future WebSocket bridge implement this protocol.
    A transport can also have ``close(request_id)``, called when nobody waits
    for the decision any more.
    """

    def submit(self, request: ApprovalRequest) -> None: ...

    def wait_for_decision(self, request_id: str, timeout: float) -> ApprovalDecision | None: ...


class InProcessApprovalTransport:
    """In-memory transport for tests and single-process operator UIs.

    Operator code calls :meth:`provide_decision` to unblock a pending request.
    """

    def __init__(self) -> None:
        self._pending: dict[str, ApprovalRequest] = {}
        self._decisions: dict[str, ApprovalDecision] = {}

    def submit(self, request: ApprovalRequest) -> None:
        self._pending[request.request_id] = request

    def provide_decision(self, decision: ApprovalDecision) -> None:
        self._decisions[decision.request_id] = decision

    def wait_for_decision(self, request_id: str, timeout: float) -> ApprovalDecision | None:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if request_id in self._decisions:
                return self._decisions.pop(request_id)
            time.sleep(0.05)
        return None

    def pending(self) -> list[ApprovalRequest]:
        return list(self._pending.values())


class FileBackedApprovalTransport:
    """JSONL-backed transport compatible with the planned events.jsonl wire format.

    Writes ``approval_request`` records to ``requests_path`` and polls
    ``decisions_path`` for matching ``approval_decision`` records. Both
    files are append-only; consumers (operator UI, web dashboard) tail
    ``requests_path`` and append to ``decisions_path``.

    Decisions are matched by ``request_id`` so multiple approvals can be
    in flight concurrently without ordering coupling. Once a decision is
    consumed the transport records the byte offset so a subsequent call
    starts reading from the next line.
    """

    def __init__(
        self,
        requests_path: str | Path,
        decisions_path: str | Path,
        *,
        poll_interval: float = 0.25,
    ) -> None:
        self._requests_path = Path(requests_path)
        self._decisions_path = Path(decisions_path)
        self._requests_path.parent.mkdir(parents=True, exist_ok=True)
        self._decisions_path.parent.mkdir(parents=True, exist_ok=True)
        self._poll_interval = poll_interval
        self._decisions_offset = 0
        self._consumed_ids: set[str] = set()
        self._pending_decisions: dict[str, ApprovalDecision] = {}
        self._run_of: dict[str, str] = {}
        self._allowed_runs: set[str] = set()
        # Every request waits in a thread of its own, and they share the offset.
        self._scan_lock = threading.Lock()

    def submit(self, request: ApprovalRequest) -> None:
        if request.run_id:
            self._run_of[request.request_id] = request.run_id
        with self._requests_path.open("a", encoding="utf-8") as fh:
            fh.write(request.to_jsonl() + "\n")

    def close(self, request_id: str) -> None:
        """Take a request back, so nobody is asked about it any more."""
        self._run_of.pop(request_id, None)
        with self._requests_path.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps({"kind": "approval_closed", "request_id": request_id}) + "\n")

    def _scan_decisions(self) -> list[ApprovalDecision]:
        if not self._decisions_path.exists():
            return []
        out: list[ApprovalDecision] = []
        with self._decisions_path.open("r", encoding="utf-8") as fh:
            fh.seek(self._decisions_offset)
            while True:
                line = fh.readline()
                if not line:
                    break
                self._decisions_offset = fh.tell()
                line = line.strip()
                if not line:
                    continue
                try:
                    obj = json.loads(line)
                except json.JSONDecodeError:
                    log.warning("malformed decision line skipped")
                    continue
                if obj.get("kind") == "approval_run":
                    if obj.get("allow") is True:
                        self._allowed_runs.add(obj.get("run_id"))
                    else:
                        self._allowed_runs.discard(obj.get("run_id"))
                    continue
                if obj.get("kind") != "approval_decision":
                    continue
                rid = obj.get("request_id")
                if not rid or rid in self._consumed_ids:
                    continue
                out.append(
                    ApprovalDecision(
                        request_id=rid,
                        action=str(obj.get("action") or "deny"),
                        operator_note=str(obj.get("operator_note") or ""),
                        redirect_args=obj.get("redirect_args"),
                        decided_at=float(obj.get("decided_at") or time.time()),
                    )
                )
        return out

    def wait_for_decision(self, request_id: str, timeout: float) -> ApprovalDecision | None:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            with self._scan_lock:
                for decision in self._scan_decisions():
                    self._pending_decisions.setdefault(decision.request_id, decision)
                decision = self._pending_decisions.pop(request_id, None)
                run_id = self._run_of.get(request_id)
                run_is_allowed = run_id is not None and run_id in self._allowed_runs
            if decision is not None:
                self._run_of.pop(request_id, None)
                self._consumed_ids.add(request_id)
                return decision
            if run_is_allowed:
                self.close(request_id)
                return ApprovalDecision(request_id, "allow", "everything in this run is allowed")
            time.sleep(self._poll_interval)
        return None


_DEFAULT_SECRET_KEYS = frozenset(
    {
        "password",
        "passwd",
        "secret",
        "token",
        "api_key",
        "apikey",
        "private_key",
        "auth",
        "authorization",
        "credentials",
        "session",
        "cookie",
    }
)


def _redact(args: Any) -> Any:
    if isinstance(args, dict):
        return {
            k: ("***REDACTED***" if k.lower() in _DEFAULT_SECRET_KEYS else _redact(v))
            for k, v in args.items()
        }
    if isinstance(args, list):
        return [_redact(v) for v in args]
    return _redact_secrets(args) if isinstance(args, str) else args


def approvals_dir() -> Path:
    """Where requests and decisions are kept, each in a folder of its own.

    Compose mounts ``decisions`` read-only here, so nothing in this process can
    approve its own action. The sandbox does not have either folder.
    """
    configured = os.environ.get("MIRAGE_APPROVALS_DIR")
    return Path(configured) if configured else Path.home() / ".mirage" / "approvals"


def _state_value(request: Any, key: str) -> Any:
    state = getattr(request, "state", None)
    return state.get(key) if isinstance(state, dict) else None


def _run_id(request: Any) -> str | None:
    """The run that this call belongs to. The server sets it; a specialist inherits it."""
    config = getattr(getattr(request, "runtime", None), "config", None) or {}
    run_id = (config.get("configurable") or {}).get("run_id")
    return str(run_id) if run_id else None


def _texts(value: Any) -> list[str]:
    if isinstance(value, dict):
        value = list(value.values())
    if isinstance(value, list):
        return [text for entry in value for text in _texts(entry)]
    return [value] if isinstance(value, str) else []


class HITLApprovalMiddleware(AgentMiddleware):
    """Pause tool execution and request operator approval for high-impact actions.

    See module docstring for stack ordering and policy semantics.
    """

    def __init__(
        self,
        policy: list[ApprovalPolicyRule],
        transport: ApprovalTransport | None = None,
        *,
        engagement_name: str = "",
        agent_name: str = "",
    ) -> None:
        super().__init__()
        self._policy = policy
        # Static transport (tests / single-process UIs). When None, the
        # transport is resolved per request from its engagement, because a
        # long-lived server serves many of them (see _resolve_transport).
        self._transport = transport
        self._transport_cache: dict[str, ApprovalTransport] = {}
        self._engagement_name = engagement_name
        self._agent_name = agent_name

    def _resolve_transport(self, request: Any) -> ApprovalTransport:
        if self._transport is not None:
            return self._transport
        engagement = self._engagement(request)
        if not is_valid_engagement_label(engagement):
            raise ValueError("the engagement of this run is not known")
        cached = self._transport_cache.get(engagement)
        if cached is not None:
            return cached
        folder = approvals_dir()
        transport = FileBackedApprovalTransport(
            folder / "requests" / f"{engagement}.jsonl",
            folder / "decisions" / f"{engagement}.jsonl",
        )
        self._transport_cache[engagement] = transport
        return transport

    def _match_rule(self, request: Any) -> ApprovalPolicyRule | None:
        name = request.tool_call["name"]
        texts = _texts(request.tool_call["args"])
        tags = self._technique_tags(request)
        for rule in self._policy:
            tag = rule.technique_tag
            if tag and any(own == tag or own.startswith(f"{tag}.") for own in tags):
                return rule
            if rule.tool_pattern and re.search(rule.tool_pattern, name):
                pattern = rule.args_pattern
                if pattern is None or any(re.search(pattern, text) for text in texts):
                    return rule
        return None

    def _engagement(self, request: Any) -> str:
        # The launcher's own value first: the model can name an engagement in its plan.
        served = os.environ.get("MIRAGE_RUNTIME_ENGAGEMENT")
        return self._engagement_name or served or _state_value(request, "engagement_name") or ""

    def _technique_tags(self, request: Any) -> list[str]:
        """The techniques of the step that this call hands out, or of the one at work."""
        call = request.tool_call
        steps = [_state_value(request, "current_objective")]
        if call["name"] == "task":
            step_id = call["args"].get("task_id")
            plan = _state_value(request, "objectives") or []
            steps += [step for step in plan if isinstance(step, dict) and step.get("id") == step_id]
        return [
            tag
            for step in steps
            if isinstance(step, dict)
            for tag in _texts([step.get("technique_id"), step.get("mitre")])
        ]

    def _ask(
        self, rule: ApprovalPolicyRule, request: Any
    ) -> tuple[ApprovalTransport, str] | ToolMessage:
        """Put the question to the operator, or refuse the call when that is impossible."""
        approval = ApprovalRequest(
            request_id=str(uuid.uuid4()),
            engagement_name=self._engagement(request),
            agent_name=self._agent_name,
            tool_name=request.tool_call["name"],
            tool_args_redacted=_redact(request.tool_call["args"]),
            matched_rule=rule,
            reason=rule.reason or "policy match",
            created_at=time.time(),
            run_id=_run_id(request),
        )
        try:
            transport = self._resolve_transport(request)
            transport.submit(approval)
        except (OSError, ValueError) as error:
            log.error("approval request failed: %s", error)
            return self._refusal(request, "the operator could not be asked")
        return transport, approval.request_id

    def _refusal(self, request: Any, note: str) -> ToolMessage:
        name = request.tool_call["name"]
        return ToolMessage(
            content=f"Denied: {name} needs the approval of the operator"
            + (f" ({note})" if note else "")
            + ". Do not try to reach the same result in another way. Continue with other work.",
            tool_call_id=request.tool_call["id"] or "",
            name=name,
            status="error",
        )

    def _decided(
        self, decision: ApprovalDecision | None, rule: ApprovalPolicyRule, request: Any
    ) -> Any:
        """The call to carry out, or the refusal for the agent."""
        action = decision.action if decision else rule.default_on_timeout
        if action == "allow":
            return request
        if decision is None:
            return self._refusal(
                request, f"no answer within {rule.timeout_seconds / 60:.0f} minutes"
            )
        if action == "redirect" and decision.redirect_args is not None:
            return request.override(tool_call={**request.tool_call, "args": decision.redirect_args})
        return self._refusal(request, decision.operator_note)

    @override
    def wrap_tool_call(self, request, handler) -> ToolMessage | Command:
        rule = self._match_rule(request)
        if rule is None:
            return handler(request)
        asked = self._ask(rule, request)
        if isinstance(asked, ToolMessage):
            return asked
        transport, request_id = asked
        decision = transport.wait_for_decision(request_id, rule.timeout_seconds)
        call = self._decided(decision, rule, request)
        return call if isinstance(call, ToolMessage) else handler(call)

    @override
    async def awrap_tool_call(self, request, handler) -> ToolMessage | Command:
        rule = self._match_rule(request)
        if rule is None:
            return await handler(request)
        asked = await asyncio.to_thread(self._ask, rule, request)
        if isinstance(asked, ToolMessage):
            return asked
        transport, request_id = asked
        # The transport blocks while it waits, so a worker thread does that and
        # the event loop stays live. In short turns, because a thread cannot be
        # stopped: a run that is cancelled would leave it behind.
        ends = time.monotonic() + rule.timeout_seconds
        decision = None
        try:
            while decision is None and (left := ends - time.monotonic()) > 0:
                decision = await asyncio.to_thread(
                    transport.wait_for_decision, request_id, min(left, _WAIT_TURN_SECONDS)
                )
        except asyncio.CancelledError:
            close = getattr(transport, "close", None)
            if close is not None:
                await asyncio.to_thread(close, request_id)
            raise
        call = self._decided(decision, rule, request)
        return call if isinstance(call, ToolMessage) else await handler(call)


_WAIT_TURN_SECONDS = 1.0

_CREDENTIAL_COMMANDS = (
    r"(?i)\b(?:(?:go)?secretsdump|mimikatz|nanodump|lsassy|donpapi|sekurlsa|lsadump|hashdump|ntdsutil)\b"
    r"|comsvcs(?:\.dll)?\W.*minidump|procdump\S*\s.*lsass|\breg(?:\.exe)?\s+save\s+hklm"
    r"|\bvssadmin\s+create\s+shadow|\b(?:nxc|netexec|crackmapexec|cme)\s.*--(?:sam|lsa|ntds)\b"
)
_DESTRUCTIVE_COMMANDS = (
    r"(?i)\b(?:vssadmin|wbadmin)\s+delete\b|\bmkfs\b|\bwipefs\b|\bdd\s.*\bof=/dev/(?!null\b)"
    r"|\brm\s+(?:-\S+\s+)+/\*?(?:\s|$)|\b(?:drop\s+(?:table|database|schema)|truncate\s+table|delete\s+from)\s"
)
_IMPLANT_COMMANDS = (
    r"(?i)\bmsfvenom\b|\bprofiles\s+generate\b"
    r"|\bgenerate\s+(?:(?:beacon|stager)\s+)?--(?:mtls|https?|dns|wg|tcp|named-pipe|os|arch|format)\b"
)

DEFAULT_HIGH_IMPACT_POLICY: list[ApprovalPolicyRule] = [
    ApprovalPolicyRule(
        technique_tag="T1003",
        reason="This step of the plan steals credentials from a system (T1003).",
    ),
    ApprovalPolicyRule(
        technique_tag="T1486",
        reason="This step of the plan encrypts data (T1486).",
    ),
    ApprovalPolicyRule(
        technique_tag="T1485",
        reason="This step of the plan destroys data (T1485).",
    ),
    ApprovalPolicyRule(
        tool_pattern=r"^bash$",
        args_pattern=_CREDENTIAL_COMMANDS,
        reason="This command steals credentials from a system.",
    ),
    ApprovalPolicyRule(
        tool_pattern=r"^bash$",
        args_pattern=_DESTRUCTIVE_COMMANDS,
        reason="This command can delete or overwrite data.",
    ),
    ApprovalPolicyRule(
        tool_pattern=r"^bash$",
        args_pattern=_IMPLANT_COMMANDS,
        reason="This command makes an implant that gives remote control over a system.",
    ),
    ApprovalPolicyRule(
        tool_pattern=r"^havoc_(?:generate_payload|task_agent)$",
        reason="This makes an implant, or gives a command to one.",
    ),
    ApprovalPolicyRule(
        tool_pattern=r"^(?:sigma_to|yara_to)_",
        reason="This changes the detection rules of a live security system.",
    ),
]

"""Tests for mirage.middleware.hitl."""

from __future__ import annotations

import asyncio
import dataclasses
import json
import re
import threading
import time
from pathlib import Path
from typing import Any

import pytest
from langchain_core.messages import ToolMessage
from langchain_core.tools import StructuredTool
from langgraph.prebuilt.tool_node import ToolCallRequest, ToolRuntime

from mirage.middleware.hitl import (
    DEFAULT_HIGH_IMPACT_POLICY,
    ApprovalDecision,
    ApprovalPolicyRule,
    ApprovalRequest,
    FileBackedApprovalTransport,
    HITLApprovalMiddleware,
    InProcessApprovalTransport,
    _redact,
)


def _Req(tool_name: str, args: dict, state: dict | None = None) -> ToolCallRequest:
    """The request LangChain really passes, so a renamed field fails here."""
    return ToolCallRequest(
        tool_call={"name": tool_name, "args": args, "id": "tc_1", "type": "tool_call"},
        tool=StructuredTool.from_function(name=tool_name, description="x", func=lambda: ""),
        state=state or {},
        runtime=None,  # type: ignore[arg-type]
    )


def _allow_handler(request):
    return ToolMessage(
        content="executed",
        tool_call_id=request.tool_call["id"],
        name=request.tool.name,
    )


def test_redact_strips_known_secret_keys():
    out = _redact({"username": "alice", "password": "p1", "api_key": "k", "x": 1})
    assert out["username"] == "alice"
    assert out["password"] == "***REDACTED***"
    assert out["api_key"] == "***REDACTED***"
    assert out["x"] == 1


def test_redact_recurses_into_nested():
    out = _redact({"outer": {"token": "x", "name": "y"}})
    assert out["outer"]["token"] == "***REDACTED***"
    assert out["outer"]["name"] == "y"


def test_inprocess_transport_roundtrip():
    t = InProcessApprovalTransport()
    req = ApprovalRequest(
        request_id="r1",
        engagement_name="e",
        agent_name="a",
        tool_name="bash",
        tool_args_redacted={},
        matched_rule=ApprovalPolicyRule(tool_pattern="bash"),
        reason="r",
        created_at=time.time(),
    )
    t.submit(req)
    assert len(t.pending()) == 1

    def _supply():
        time.sleep(0.05)
        t.provide_decision(ApprovalDecision(request_id="r1", action="allow"))

    threading.Thread(target=_supply, daemon=True).start()
    decision = t.wait_for_decision("r1", timeout=1.0)
    assert decision is not None
    assert decision.action == "allow"


def test_inprocess_transport_times_out_when_no_decision():
    t = InProcessApprovalTransport()
    req = ApprovalRequest(
        request_id="r2",
        engagement_name="",
        agent_name="",
        tool_name="bash",
        tool_args_redacted={},
        matched_rule=ApprovalPolicyRule(tool_pattern="bash"),
        reason="",
        created_at=time.time(),
    )
    t.submit(req)
    assert t.wait_for_decision("r2", timeout=0.2) is None


def test_filebacked_transport_roundtrip(tmp_path: Path):
    requests = tmp_path / "requests.jsonl"
    decisions = tmp_path / "decisions.jsonl"
    transport = FileBackedApprovalTransport(requests, decisions, poll_interval=0.05)
    req = ApprovalRequest(
        request_id="r3",
        engagement_name="eng",
        agent_name="recon",
        tool_name="bash",
        tool_args_redacted={"cmd": "id"},
        matched_rule=ApprovalPolicyRule(tool_pattern="bash"),
        reason="audit",
        created_at=time.time(),
    )
    transport.submit(req)
    assert "approval_request" in requests.read_text(encoding="utf-8")

    decisions.write_text(
        json.dumps(
            {
                "kind": "approval_decision",
                "request_id": "r3",
                "action": "allow",
                "operator_note": "looks fine",
                "decided_at": time.time(),
            }
        )
        + "\n",
        encoding="utf-8",
    )
    decision = transport.wait_for_decision("r3", timeout=2.0)
    assert decision is not None
    assert decision.action == "allow"
    assert decision.operator_note == "looks fine"


def test_filebacked_transport_returns_none_on_timeout(tmp_path: Path):
    transport = FileBackedApprovalTransport(
        tmp_path / "r.jsonl", tmp_path / "d.jsonl", poll_interval=0.05
    )
    transport.submit(
        ApprovalRequest(
            request_id="r4",
            engagement_name="",
            agent_name="",
            tool_name="bash",
            tool_args_redacted={},
            matched_rule=ApprovalPolicyRule(tool_pattern="bash"),
            reason="",
            created_at=time.time(),
        )
    )
    assert transport.wait_for_decision("r4", timeout=0.2) is None


@pytest.mark.parametrize("decision_order", [("first", "second"), ("second", "first")])
def test_filebacked_decisions_survive_waiting_for_another_request(
    tmp_path: Path, decision_order: tuple[str, str]
) -> None:
    decisions = tmp_path / "decisions.jsonl"
    transport = FileBackedApprovalTransport(
        tmp_path / "requests.jsonl", decisions, poll_interval=0.001
    )
    actions = {"first": "allow", "second": "deny"}
    decisions.write_text(
        "".join(
            json.dumps(
                {
                    "kind": "approval_decision",
                    "request_id": request_id,
                    "action": actions[request_id],
                }
            )
            + "\n"
            for request_id in decision_order
        ),
        encoding="utf-8",
    )
    first = transport.wait_for_decision("first", timeout=0.1)
    second = transport.wait_for_decision("second", timeout=0.1)
    assert first is not None and first.request_id == "first" and first.action == "allow"
    assert second is not None and second.request_id == "second" and second.action == "deny"


def test_filebacked_timeout_preserves_a_different_requests_decision(tmp_path: Path) -> None:
    decisions = tmp_path / "decisions.jsonl"
    transport = FileBackedApprovalTransport(
        tmp_path / "requests.jsonl", decisions, poll_interval=0.001
    )
    decisions.write_text(
        json.dumps({"kind": "approval_decision", "request_id": "pending", "action": "deny"}) + "\n",
        encoding="utf-8",
    )
    assert transport.wait_for_decision("unanswered", timeout=0.02) is None
    pending = transport.wait_for_decision("pending", timeout=0.1)
    assert pending is not None and pending.request_id == "pending" and pending.action == "deny"


def test_middleware_passes_through_unmatched_tools():
    t = InProcessApprovalTransport()
    mw = HITLApprovalMiddleware(
        policy=[ApprovalPolicyRule(tool_pattern=r"^dangerous_tool$")],
        transport=t,
    )
    request = _Req("safe_tool", {"x": 1})
    result = mw.wrap_tool_call(request, _allow_handler)
    assert result.content == "executed"
    assert t.pending() == []


def test_middleware_blocks_matched_tool_until_decision():
    t = InProcessApprovalTransport()
    mw = HITLApprovalMiddleware(
        policy=[ApprovalPolicyRule(tool_pattern=r"^dangerous$", timeout_seconds=2.0)],
        transport=t,
    )
    request = _Req("dangerous", {"target": "10.0.0.1"})

    def _approve():
        time.sleep(0.1)
        pending = t.pending()
        assert len(pending) == 1
        t.provide_decision(ApprovalDecision(request_id=pending[0].request_id, action="allow"))

    threading.Thread(target=_approve, daemon=True).start()
    result = mw.wrap_tool_call(request, _allow_handler)
    assert result.content == "executed"


def test_middleware_denies_on_timeout_by_default():
    t = InProcessApprovalTransport()
    mw = HITLApprovalMiddleware(
        policy=[
            ApprovalPolicyRule(
                tool_pattern=r"^dangerous$",
                timeout_seconds=0.15,
                default_on_timeout="deny",
            )
        ],
        transport=t,
    )
    request = _Req("dangerous", {})
    result = mw.wrap_tool_call(request, _allow_handler)
    assert isinstance(result, ToolMessage)
    assert result.status == "error"
    assert "denied" in result.content.lower()


def test_middleware_matches_by_technique_tag():
    t = InProcessApprovalTransport()
    mw = HITLApprovalMiddleware(
        policy=[ApprovalPolicyRule(technique_tag="T1003", timeout_seconds=0.2)],
        transport=t,
    )
    state = {"current_objective": {"technique_id": "T1003"}}
    request = _Req("any_tool", {}, state=state)

    threading.Thread(
        target=lambda: (
            time.sleep(0.05),
            t.provide_decision(
                ApprovalDecision(request_id=t.pending()[0].request_id, action="allow")
            ),
        ),
        daemon=True,
    ).start()
    result = mw.wrap_tool_call(request, _allow_handler)
    assert result.content == "executed"


def test_middleware_redacts_secrets_in_request_payload():
    t = InProcessApprovalTransport()
    mw = HITLApprovalMiddleware(
        policy=[ApprovalPolicyRule(tool_pattern=r"^dangerous$", timeout_seconds=0.15)],
        transport=t,
    )
    request = _Req("dangerous", {"username": "u", "password": "very-secret"})
    mw.wrap_tool_call(request, _allow_handler)
    pending = t.pending()
    assert pending
    args = pending[0].tool_args_redacted
    assert args["username"] == "u"
    assert args["password"] == "***REDACTED***"


@pytest.mark.asyncio
async def test_middleware_async_path_blocks_and_allows():
    t = InProcessApprovalTransport()
    mw = HITLApprovalMiddleware(
        policy=[ApprovalPolicyRule(tool_pattern=r"^dangerous$", timeout_seconds=2.0)],
        transport=t,
    )
    request = _Req("dangerous", {})

    async def _async_handler(req):
        return ToolMessage(content="async-ok", tool_call_id=req.tool_call["id"], name=req.tool.name)

    def _approve():
        time.sleep(0.05)
        t.provide_decision(ApprovalDecision(request_id=t.pending()[0].request_id, action="allow"))

    threading.Thread(target=_approve, daemon=True).start()
    result = await mw.awrap_tool_call(request, _async_handler)
    assert result.content == "async-ok"


class _SleepingTransport:
    """Fake transport whose ``wait_for_decision`` blocks on ``time.sleep``
    before returning a decision — used to prove ``awrap_tool_call`` offloads
    the wait to a thread instead of freezing the event loop."""

    def __init__(self, sleep_for: float = 0.3) -> None:
        self._sleep_for = sleep_for
        self.submitted: list[ApprovalRequest] = []

    def submit(self, request: ApprovalRequest) -> None:
        self.submitted.append(request)

    def wait_for_decision(self, request_id: str, timeout: float) -> ApprovalDecision | None:
        time.sleep(self._sleep_for)  # blocking, like FileBackedApprovalTransport
        return ApprovalDecision(request_id=request_id, action="allow")


@pytest.mark.asyncio
async def test_awrap_does_not_block_event_loop():
    """``awrap_tool_call`` must offload the blocking ``wait_for_decision``
    to a worker thread (asyncio.to_thread) so the event loop keeps running."""
    transport = _SleepingTransport(sleep_for=0.3)
    mw = HITLApprovalMiddleware(
        policy=[ApprovalPolicyRule(tool_pattern=r"^dangerous$", timeout_seconds=2.0)],
        transport=transport,
    )
    request = _Req("dangerous", {})

    async def _async_handler(req):
        return ToolMessage(content="async-ok", tool_call_id=req.tool_call["id"], name=req.tool.name)

    ticks = 0

    async def _ticker():
        nonlocal ticks
        while True:
            await asyncio.sleep(0.02)
            ticks += 1

    ticker = asyncio.create_task(_ticker())
    result = await mw.awrap_tool_call(request, _async_handler)
    ticker.cancel()

    assert result.content == "async-ok"
    # If the loop had been frozen during the 0.3s blocking wait, the ticker
    # could not have advanced. Several ticks prove the loop stayed live.
    assert ticks >= 3


def test_resolve_transport_uses_static_when_set():
    t = InProcessApprovalTransport()
    mw = HITLApprovalMiddleware(policy=[], transport=t)
    assert mw._resolve_transport(_Req("x", {})) is t


def _undecided(policy: list[ApprovalPolicyRule], request: ToolCallRequest) -> list[ApprovalRequest]:
    """What the operator is asked for this call, with nobody there to answer."""
    transport = InProcessApprovalTransport()
    policy = [dataclasses.replace(rule, timeout_seconds=0.01) for rule in policy]
    HITLApprovalMiddleware(policy, transport).wrap_tool_call(request, _allow_handler)
    return transport.pending()


def test_the_operator_sees_the_arguments_and_the_refusal_belongs_to_the_call():
    transport = InProcessApprovalTransport()
    mw = HITLApprovalMiddleware(
        [ApprovalPolicyRule(tool_pattern="^x$", timeout_seconds=0.01)], transport
    )
    result = mw.wrap_tool_call(_Req("x", {"target": "10.0.0.1"}), _allow_handler)
    assert transport.pending()[0].tool_args_redacted == {"target": "10.0.0.1"}
    assert (result.tool_call_id, result.name, result.status) == ("tc_1", "x", "error")


def test_a_redirect_runs_the_arguments_of_the_operator():
    transport = InProcessApprovalTransport()
    mw = HITLApprovalMiddleware(
        [ApprovalPolicyRule(tool_pattern="^x$", timeout_seconds=2)], transport
    )

    def _redirect():
        while not transport.pending():
            time.sleep(0.01)
        transport.provide_decision(
            ApprovalDecision(transport.pending()[0].request_id, "redirect", redirect_args={"a": 2})
        )

    threading.Thread(target=_redirect, daemon=True).start()
    seen = []
    mw.wrap_tool_call(
        _Req("x", {"a": 1}), lambda req: (seen.append(req.tool_call), _allow_handler(req))[1]
    )
    assert (seen[0]["args"], seen[0]["id"]) == ({"a": 2}, "tc_1")


def test_secrets_inside_a_command_are_hidden():
    command = "secretsdump.py corp/admin:Winter2026@10.0.0.5"
    [asked] = _undecided(DEFAULT_HIGH_IMPACT_POLICY, _Req("bash", {"command": command}))
    shown = asked.tool_args_redacted["command"]
    assert "Winter2026" not in shown
    assert shown.startswith("secretsdump.py corp/admin:") and shown.endswith("@10.0.0.5")


def test_no_answer_means_no_and_a_phone_has_half_an_hour():
    for rule in DEFAULT_HIGH_IMPACT_POLICY:
        assert (rule.default_on_timeout, rule.timeout_seconds) == ("deny", 1800)


@pytest.mark.parametrize(
    "command",
    [
        "secretsdump.py corp/a@10.0.0.5",
        "/opt/impacket/secretsdump.py -just-dc corp/a@10.0.0.5",
        "nxc smb 10.0.0.5 -u a -p b --ntds",
        "sekurlsa::logonpasswords",
        "reg save HKLM\\SAM sam.hive",
        "rundll32 comsvcs.dll, MiniDump 612 out.dmp full",
        "vssadmin delete shadows /all /quiet",
        "mysql -e 'DROP TABLE users'",
        "psql -c 'delete from orders'",
        "dd if=/dev/zero of=/dev/sda",
        "rm -rf / --no-preserve-root",
        "generate beacon --mtls 10.0.0.9 --os linux",
        "msfvenom -p linux/x64/shell_reverse_tcp -o x",
    ],
)
def test_risky_commands_need_approval(command: str):
    assert len(_undecided(DEFAULT_HIGH_IMPACT_POLICY, _Req("bash", {"command": command}))) == 1


@pytest.mark.parametrize(
    "command",
    [
        "nmap -sV 10.0.0.5",
        "nxc smb 10.0.0.5 --shares",
        "rm -rf /tmp/scan /workspace/noctua/.scratch",
        "sqlmap -u https://shop.test/?id=1 --batch",
        "openssl rand -hex 8 # generate a name",
        "dd if=/dev/urandom of=/tmp/x bs=1k count=1",
        "",
    ],
)
def test_ordinary_commands_run_without_a_question(command: str):
    assert _undecided(DEFAULT_HIGH_IMPACT_POLICY, _Req("bash", {"command": command})) == []


def test_handing_out_a_risky_step_needs_approval():
    """Only the coordinator holds the plan, so it asks when it hands out the step."""
    state = {
        "objectives": [
            {"id": "O1", "title": "Dump credentials", "mitre": ["T1078", "T1003.006"]},
            {"id": "O2", "title": "Look around", "mitre": ["T1046"]},
        ]
    }
    for step, questions in (("O1", 1), ("O2", 0), ("O9", 0)):
        call = _Req("task", {"task_id": step, "description": "go", "subagent_type": "recon"}, state)
        assert len(_undecided(DEFAULT_HIGH_IMPACT_POLICY, call)) == questions, step


def test_every_tool_in_the_policy_exists():
    """A rule for a tool that nobody has looks like protection and is none."""
    from mirage.tools import C2_HAVOC_TOOLS, DEFENSE_TOOLS

    names = ["bash", *(tool.name for tool in [*C2_HAVOC_TOOLS, *DEFENSE_TOOLS])]
    for rule in DEFAULT_HIGH_IMPACT_POLICY:
        if rule.tool_pattern:
            assert any(re.search(rule.tool_pattern, name) for name in names), rule.tool_pattern


def _file_backed(monkeypatch, folder: Path, seconds: float = 5) -> HITLApprovalMiddleware:
    monkeypatch.setenv("MIRAGE_APPROVALS_DIR", str(folder))
    monkeypatch.delenv("MIRAGE_RUNTIME_ENGAGEMENT", raising=False)
    return HITLApprovalMiddleware([ApprovalPolicyRule(tool_pattern="^x$", timeout_seconds=seconds)])


def test_requests_and_decisions_stay_out_of_the_workspace(tmp_path: Path, monkeypatch):
    """The agent's own commands can write in the workspace, so a decision there proves nothing."""
    workspace, folder = tmp_path / "workspace", tmp_path / "approvals"
    forged = workspace / "approvals"
    forged.mkdir(parents=True)
    mw = _file_backed(monkeypatch, folder, 0.3)
    state = {"engagement_name": "noctua", "workspace_path": str(workspace)}

    def _forge():
        while not (folder / "requests" / "noctua.jsonl").exists():
            time.sleep(0.01)
        asked = json.loads((folder / "requests" / "noctua.jsonl").read_text().splitlines()[0])
        line = {"kind": "approval_decision", "request_id": asked["request_id"], "action": "allow"}
        (forged / "decisions.jsonl").write_text(json.dumps(line) + "\n")

    threading.Thread(target=_forge, daemon=True).start()
    assert mw.wrap_tool_call(_Req("x", {}, state), _allow_handler).status == "error"


def test_every_engagement_has_its_own_files(tmp_path: Path, monkeypatch):
    mw = _file_backed(monkeypatch, tmp_path)
    first = mw._resolve_transport(_Req("x", {}, {"engagement_name": "eng-a"}))
    other = mw._resolve_transport(_Req("x", {}, {"engagement_name": "eng-b"}))
    assert first is not other
    assert first._requests_path == tmp_path / "requests" / "eng-a.jsonl"
    assert first._decisions_path == tmp_path / "decisions" / "eng-a.jsonl"
    assert mw._resolve_transport(_Req("x", {}, {"engagement_name": "eng-a"})) is first


def test_the_engagement_of_the_launcher_wins_over_the_state(tmp_path: Path, monkeypatch):
    mw = _file_backed(monkeypatch, tmp_path)
    monkeypatch.setenv("MIRAGE_RUNTIME_ENGAGEMENT", "served")
    transport = mw._resolve_transport(_Req("x", {}, {"engagement_name": "other"}))
    assert transport._requests_path.name == "served.jsonl"


@pytest.mark.parametrize("name", ["", "../../etc", "a/b", ".."])
def test_an_action_that_cannot_be_asked_about_is_refused(tmp_path: Path, monkeypatch, name: str):
    mw = _file_backed(monkeypatch, tmp_path / "approvals")
    result = mw.wrap_tool_call(_Req("x", {}, {"engagement_name": name}), _allow_handler)
    assert result.status == "error" and "could not be asked" in result.content
    assert not list(tmp_path.rglob("*.jsonl"))


def test_an_unwritable_folder_refuses_the_action(tmp_path: Path, monkeypatch):
    (tmp_path / "file").write_text("")
    mw = _file_backed(monkeypatch, tmp_path / "file")
    result = mw.wrap_tool_call(_Req("x", {}, {"engagement_name": "noctua"}), _allow_handler)
    assert result.status == "error" and "could not be asked" in result.content


@pytest.mark.asyncio
async def test_stopping_the_run_withdraws_the_question(tmp_path: Path, monkeypatch):
    mw = _file_backed(monkeypatch, tmp_path, 1800)
    file = tmp_path / "requests" / "noctua.jsonl"

    async def _never(_req):
        raise AssertionError("the action ran")

    call = asyncio.create_task(
        mw.awrap_tool_call(_Req("x", {}, {"engagement_name": "noctua"}), _never)
    )
    while not file.exists():
        await asyncio.sleep(0.01)
    started = time.monotonic()
    call.cancel()
    with pytest.raises(asyncio.CancelledError):
        await call
    assert time.monotonic() - started < 1
    lines: list[dict[str, Any]] = []
    for _ in range(100):
        lines = [json.loads(line) for line in file.read_text().splitlines()]
        if len(lines) == 2:
            break
        await asyncio.sleep(0.01)
    assert [line["kind"] for line in lines] == ["approval_request", "approval_closed"]
    assert lines[0]["request_id"] == lines[1]["request_id"]
    # Threads that keep waiting would hold up the end of the process.
    await asyncio.wait_for(asyncio.get_running_loop().shutdown_default_executor(), 3)


RUN, NEXT_RUN = "run-1", "run-2"


def _in_run(run_id: str | None, tool: str = "x") -> ToolCallRequest:
    config: Any = {"configurable": {"run_id": run_id} if run_id else {}}
    runtime = ToolRuntime(
        state={}, context=None, config=config, stream_writer=lambda _: None, tool_call_id="tc_1",
        store=None,
    )  # fmt: skip
    return dataclasses.replace(_Req(tool, {}, {"engagement_name": "noctua"}), runtime=runtime)


def _switch(folder: Path, run_id: str, allow: object) -> None:
    """What the workspace writes when the operator turns the switch."""
    file = folder / "decisions" / "noctua.jsonl"
    file.parent.mkdir(parents=True, exist_ok=True)
    with file.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps({"kind": "approval_run", "run_id": run_id, "allow": allow}) + "\n")


def _requests(folder: Path) -> list[dict[str, Any]]:
    file = folder / "requests" / "noctua.jsonl"
    return [json.loads(line) for line in file.read_text().splitlines()]


def test_the_switch_allows_every_action_of_its_run_and_of_no_other(tmp_path: Path, monkeypatch):
    mw = _file_backed(monkeypatch, tmp_path, 0.3)
    _switch(tmp_path, RUN, True)
    for _ in range(2):
        assert mw.wrap_tool_call(_in_run(RUN), _allow_handler).content == "executed"
    for other in (NEXT_RUN, None):
        assert mw.wrap_tool_call(_in_run(other), _allow_handler).status == "error"


def test_a_switch_without_a_run_allows_nothing(tmp_path: Path, monkeypatch):
    mw = _file_backed(monkeypatch, tmp_path, 0.3)
    _switch(tmp_path, None, True)  # type: ignore[arg-type]
    assert mw.wrap_tool_call(_in_run(None), _allow_handler).status == "error"


def test_the_switch_can_be_turned_off_again(tmp_path: Path, monkeypatch):
    mw = _file_backed(monkeypatch, tmp_path, 0.3)
    _switch(tmp_path, RUN, True)
    assert mw.wrap_tool_call(_in_run(RUN), _allow_handler).content == "executed"
    _switch(tmp_path, RUN, False)
    assert mw.wrap_tool_call(_in_run(RUN), _allow_handler).status == "error"


@pytest.mark.parametrize("allow", ["true", 1, None])
def test_only_a_plain_yes_turns_the_switch_on(tmp_path: Path, monkeypatch, allow: object):
    mw = _file_backed(monkeypatch, tmp_path, 0.3)
    _switch(tmp_path, RUN, allow)
    assert mw.wrap_tool_call(_in_run(RUN), _allow_handler).status == "error"


@pytest.mark.asyncio
async def test_the_switch_also_answers_what_already_waits(tmp_path: Path, monkeypatch):
    mw = _file_backed(monkeypatch, tmp_path)

    async def _handler(req):
        return _allow_handler(req)

    calls = [asyncio.create_task(mw.awrap_tool_call(_in_run(RUN), _handler)) for _ in range(2)]
    while not (tmp_path / "requests" / "noctua.jsonl").exists() or len(_requests(tmp_path)) < 2:
        await asyncio.sleep(0.01)
    _switch(tmp_path, RUN, True)
    results = await asyncio.wait_for(asyncio.gather(*calls), 3)
    assert [result.content for result in results] == ["executed", "executed"]


def test_what_the_switch_allowed_is_on_record_and_not_open(tmp_path: Path, monkeypatch):
    mw = _file_backed(monkeypatch, tmp_path)
    _switch(tmp_path, RUN, True)
    mw.wrap_tool_call(_in_run(RUN), _allow_handler)
    asked, closed = _requests(tmp_path)
    assert (asked["kind"], asked["run_id"]) == ("approval_request", RUN)
    assert (closed["kind"], closed["request_id"]) == ("approval_closed", asked["request_id"])


def test_a_no_for_one_action_wins_over_the_switch(tmp_path: Path, monkeypatch):
    _file_backed(monkeypatch, tmp_path)
    transport = FileBackedApprovalTransport(
        tmp_path / "requests" / "noctua.jsonl", tmp_path / "decisions" / "noctua.jsonl"
    )
    rule = ApprovalPolicyRule(tool_pattern="^x$")
    transport.submit(
        ApprovalRequest("r1", "noctua", "a", "x", {}, rule, "", time.time(), run_id=RUN)
    )
    line = {"kind": "approval_decision", "request_id": "r1", "action": "deny"}
    (tmp_path / "decisions" / "noctua.jsonl").write_text(json.dumps(line) + "\n")
    _switch(tmp_path, RUN, True)
    decision = transport.wait_for_decision("r1", 1)
    assert decision is not None and decision.action == "deny"

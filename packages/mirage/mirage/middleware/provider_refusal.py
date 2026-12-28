"""Record what a model provider declined, so the rest of a plan can go on.

A provider can decline a request for its own policy reasons. The decision is
the provider's: the declined work is recorded as not tested and is not asked
again, reworded or handed to another agent. Only the operator can reopen it.
"""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from typing import Any

from deepagents.backends.protocol import BackendProtocol
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, ToolMessage
from langgraph.types import Command

from mirage.tools.opplan import _inspect_objective_rows, _persist_opplan_to_backend
from mirage_core.types.engagement import ObjectiveOutcome, ObjectiveStatus

DECLINED = ObjectiveOutcome.PROVIDER_DECLINED.value
OPEN = frozenset({ObjectiveStatus.PENDING.value, ObjectiveStatus.IN_PROGRESS.value})

#: The start of the notice that ``config/claude_code_handler.py`` writes.
NOTICE = "The model provider declined this request"
# A specialist returns only text. Its answer ends with the notice; a report that
# merely mentions an earlier refusal does not.
_FINAL_NOTICE = re.compile(
    r"(?:^|\n)[ \t]*" + re.escape(NOTICE) + r"(?: \((?P<category>[\w-]+)\))?\.[^\n]*"
    r"(?:\s|</[A-Z_]+>|\[MIRAGE_[^\]\n]*\])*$"
)
_ANY_NOTICE = re.compile(re.escape(NOTICE) + r" \((?P<category>[\w-]+)\)")


def is_refusal(message: BaseMessage) -> bool:
    return (
        isinstance(message, AIMessage)
        and message.response_metadata.get("finish_reason") == "content_filter"
    )


def _is_operator(message: BaseMessage) -> bool:
    return isinstance(message, HumanMessage) and not message.additional_kwargs.get(
        "mirage_internal"
    )


def _is_note(message: BaseMessage) -> bool:
    return bool(message.additional_kwargs.get("mirage_refusal"))


def refusal_category(message: BaseMessage) -> str:
    # The runtime may have added text to a specialist's answer since.
    found = _FINAL_NOTICE.search(message.text) or _ANY_NOTICE.search(message.text)
    return (found and found["category"]) or ""


def _result_messages(result: ToolMessage | Command[Any]) -> list[ToolMessage]:
    if isinstance(result, ToolMessage):
        return [result]
    update = result.update if isinstance(result.update, dict) else {}
    return [m for m in update.get("messages", []) if isinstance(m, ToolMessage)]


def is_declined_result(result: ToolMessage | Command[Any]) -> bool:
    """Whether a specialist's answer ends with the provider's refusal."""
    return any(_FINAL_NOTICE.search(message.text) for message in _result_messages(result))


def mark_declined_result[T: (ToolMessage | Command[Any])](result: T) -> T:
    for message in _result_messages(result):
        message.additional_kwargs["mirage_declined"] = True
    return result


def refused_objective(state: Mapping[str, Any]) -> str | None:
    """The open objective the agent was working on when it was declined.

    Returns None when that is not certain; nothing is recorded then.
    """
    rows = {row["id"]: row for row in state.get("objectives") or []}
    worked = False
    for message in reversed(state["messages"][:-1]):
        if _is_operator(message) or _is_note(message) or is_refusal(message):
            break
        if not isinstance(message, AIMessage):
            continue
        for call in reversed(message.tool_calls):
            worked = True
            args = call["args"]
            named = rows.get(args.get("objective_id") or args.get("task_id"))
            if named is None:
                continue
            if named["status"] in OPEN:
                return named["id"]
            return _single_active(rows)
    return _single_active(rows) if worked else None


def _single_active(rows: Mapping[str, Mapping[str, Any]]) -> str | None:
    active = [key for key, row in rows.items() if row["status"] == ObjectiveStatus.IN_PROGRESS]
    return active[0] if len(active) == 1 else None


def refused_tasks(state: Mapping[str, Any]) -> dict[str, str]:
    """Objectives whose specialist was just declined, with the category."""
    returned: list[ToolMessage] = []
    for message in reversed(state.get("messages") or []):
        if isinstance(message, ToolMessage):
            returned.append(message)
            continue
        if not isinstance(message, AIMessage):
            return {}
        assigned = {
            call["id"]: str(call["args"].get("task_id", ""))
            for call in message.tool_calls
            if call["name"] == "task"
        }
        open_ids = {row["id"] for row in state.get("objectives") or [] if row["status"] in OPEN}
        return {
            assigned[result.tool_call_id]: refusal_category(result)
            for result in reversed(returned)
            if assigned.get(result.tool_call_id) in open_ids
            and result.additional_kwargs.get("mirage_declined")
        }
    return {}


def operator_spoke_since_refusal(messages: Sequence[BaseMessage]) -> bool:
    for message in reversed(messages):
        if _is_operator(message):
            return True
        if _is_note(message) or is_refusal(message):
            return False
    return True


def ready_ids(state: Mapping[str, Any]) -> tuple[str, ...]:
    """Objectives that can go on now: status-ready ones and active ones."""
    rows = state.get("objectives") or []
    active = tuple(row["id"] for row in rows if row["status"] == ObjectiveStatus.IN_PROGRESS)
    ready = _inspect_objective_rows(rows, state.get("plan_facts") or []).status_ready_ids
    return (*active, *(key for key in ready if key not in active))


def has_declined(state: Mapping[str, Any]) -> bool:
    return any(
        row["status"] == ObjectiveStatus.BLOCKED and row.get("outcome") == DECLINED
        for row in state.get("objectives") or []
    )


def record_declined(
    backend: BackendProtocol, state: Mapping[str, Any], declined: Mapping[str, str]
) -> dict[str, Any] | None:
    """Block the objectives in the plan. None when it could not be saved."""
    revision = int(state.get("plan_revision") or 0)
    if not declined or not revision:
        return None
    rows = [dict(row) for row in state.get("objectives") or []]
    for row in rows:
        if row["id"] not in declined:
            continue
        category = declined[row["id"]]
        reason = f"Not tested: the model provider declined the request{f' ({category})' if category else ''}."
        row.update(
            status=ObjectiveStatus.BLOCKED.value,
            outcome=DECLINED,
            owner="",
            notes="\n".join(part for part in (row.get("notes"), reason) if part),
        )
    facts = state.get("plan_facts") or []
    if _inspect_objective_rows(rows, facts).issues:
        return None
    error = _persist_opplan_to_backend(
        backend,
        state.get("workspace_path"),
        rows,
        state.get("engagement_name", ""),
        state.get("threat_profile", ""),
        revision=revision + 1,
        facts=facts,
        strict=True,
        expected_revision=revision,
    )
    if error:
        return None
    return {"objectives": rows, "plan_revision": revision + 1}


def refusal_note(declined: Mapping[str, str], revision: int) -> HumanMessage:
    return HumanMessage(
        content=(
            "The model provider declined the work on objective "
            f"{', '.join(declined)}. The runtime recorded it in OPPLAN revision {revision} as "
            "blocked with outcome provider-declined: not tested. This decision stands. Do not "
            "retry, rephrase or split that work, and do not hand it to another agent; only the "
            "operator can reopen it. Continue with other status-ready objectives that do not "
            "need it. If only reporting waits for it, change that dependency with commit_opplan. "
            "The report must list it as untested coverage, never as a negative result."
        ),
        additional_kwargs={"mirage_internal": True, "mirage_refusal": True},
    )

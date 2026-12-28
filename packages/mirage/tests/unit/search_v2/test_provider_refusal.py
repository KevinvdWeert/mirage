"""A declined request blocks one objective, not the whole plan."""

import json
from pathlib import Path
from typing import Any

import pytest
from deepagents.backends import FilesystemBackend
from langchain.agents import create_agent
from langchain.agents.middleware import AgentMiddleware
from langchain.tools import tool
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
from langchain_core.runnables import RunnableConfig
from langgraph.checkpoint.memory import InMemorySaver

from mirage.middleware.opplan import OPPLANState
from mirage.middleware.provider_refusal import (
    NOTICE,
    is_declined_result,
    mark_declined_result,
    operator_spoke_since_refusal,
    record_declined,
    refused_objective,
    refused_tasks,
)
from mirage.middleware.search_runtime import SearchRuntimeMiddleware
from mirage.tools.opplan import build_opplan_tools
from mirage_core.types.engagement import Objective

WORKSPACE = "/workspace/engagement"
PLAN = "workspace/engagement/plan/opplan.json"
REFUSAL = AIMessage(
    content=f"{NOTICE} (cyber). Declined.", response_metadata={"finish_reason": "content_filter"}
)


class PlanState(AgentMiddleware):
    state_schema = OPPLANState


def row(identifier: str, status: str = "pending", **extra: Any) -> dict[str, Any]:
    return Objective.model_validate(
        {
            "id": identifier,
            "phase": "recon",
            "title": f"Objective {identifier}",
            "description": "Synthetic",
            "acceptance_criteria": ["Synthetic"],
            "priority": 1,
            "status": status,
            **extra,
        }
    ).model_dump(mode="json")


def call(name: str, **args: Any) -> AIMessage:
    return AIMessage(content="", tool_calls=[{"id": f"{name}-{args}", "name": name, "args": args}])


def copy(message: AIMessage) -> AIMessage:
    return message.model_copy(update={"id": None})


def run(tmp_path: Path, rows: list[dict[str, Any]], responses: list[AIMessage], **plan: Any):
    from .helpers import ToolModel

    @tool(description="Synthetic specialist; never contacts a target")
    def task(description: str, task_id: str) -> str:
        return description

    @tool(description="Synthetic lookup")
    def get_objective(objective_id: str) -> str:
        return objective_id

    (tmp_path / PLAN).parent.mkdir(parents=True)
    (tmp_path / PLAN).write_text(json.dumps({"revision": 5}))
    graph = create_agent(
        ToolModel(responses=responses),
        tools=[task, get_objective],
        middleware=[
            PlanState(),
            SearchRuntimeMiddleware(FilesystemBackend(root_dir=tmp_path, virtual_mode=True)),
        ],
        checkpointer=InMemorySaver(),
    )
    config: RunnableConfig = {"configurable": {"thread_id": "t", "search_policy_version": 2}}
    values = {"objectives": rows, "plan_revision": 5, "workspace_path": WORKSPACE, **plan}
    graph.update_state(config, values, as_node="tools")
    result = graph.invoke({"messages": [HumanMessage(content="Continue")]}, config=config)
    saved = json.loads((tmp_path / PLAN).read_text())
    return result, saved


def notes(result: dict[str, Any]) -> list[Any]:
    return [m for m in result["messages"] if m.additional_kwargs.get("mirage_refusal")]


def test_declined_objective_is_recorded_and_the_rest_goes_on(tmp_path: Path) -> None:
    result, saved = run(
        tmp_path,
        [row("a"), row("b")],
        [
            call("get_objective", objective_id="a"),
            REFUSAL,
            call("get_objective", objective_id="b"),
            copy(REFUSAL),
        ],
    )
    # Each refusal blocks its own objective; after the last one nothing is left.
    assert [r["status"] for r in result["objectives"]] == ["blocked", "blocked"]
    assert {r["outcome"] for r in result["objectives"]} == {"provider-declined"}
    assert "(cyber)" in result["objectives"][0]["notes"]
    assert len(notes(result)) == 1 and "objective a." in notes(result)[0].content
    assert saved["revision"] == result["plan_revision"] == 7
    assert [o["status"] for o in saved["objectives"]] == ["blocked", "blocked"]


def test_second_refusal_without_new_work_ends_the_turn(tmp_path: Path) -> None:
    result, _ = run(
        tmp_path,
        [row("a"), row("b")],
        [call("get_objective", objective_id="a"), REFUSAL, copy(REFUSAL)],
    )
    assert [r["status"] for r in result["objectives"]] == ["blocked", "pending"]
    assert len(notes(result)) == 1


def test_declined_specialist_blocks_only_its_objective(tmp_path: Path) -> None:
    result, _ = run(
        tmp_path,
        [row("a", "in-progress"), row("b", blocked_by=["a"])],
        [
            call("task", description=f"Partial.\n\n{NOTICE} (cyber). Declined.", task_id="a"),
            AIMessage(content="Objective a was not tested."),
        ],
    )
    assert [r["status"] for r in result["objectives"]] == ["blocked", "pending"]
    assert len(notes(result)) == 1
    # Only work behind the declined objective is left: no push to go on.
    assert result["messages"][-1].content == "Objective a was not tested."


def test_nothing_is_recorded_when_the_plan_was_not_saved(tmp_path: Path) -> None:
    result, saved = run(
        tmp_path,
        [row("a"), row("b")],
        [call("get_objective", objective_id="a"), REFUSAL],
        plan_revision=4,
    )
    assert result["objectives"][0]["status"] == "pending"
    assert saved == {"revision": 5}


@pytest.mark.parametrize(
    ("rows", "work", "expected"),
    [
        ([row("a", "in-progress"), row("b")], [call("bash", command="id")], "a"),
        ([row("a", "in-progress"), row("b", "in-progress")], [call("bash", command="id")], None),
        ([row("a", "in-progress")], [], None),
        ([row("a", "completed"), row("b")], [call("get_objective", objective_id="a")], None),
    ],
)
def test_uncertain_refusals_are_not_pinned_on_an_objective(rows, work, expected) -> None:
    messages = [HumanMessage(content="Go"), *work, REFUSAL]
    assert refused_objective({"objectives": rows, "messages": messages}) == expected


def test_report_that_mentions_a_refusal_is_not_a_refusal() -> None:
    def state(text: str) -> dict[str, Any]:
        request = call("task", task_id="a")
        reply = ToolMessage(content=text, tool_call_id=request.tool_calls[0]["id"])
        if is_declined_result(reply):
            mark_declined_result(reply)
        return {"objectives": [row("a", "in-progress")], "messages": [request, reply]}

    assert refused_tasks(state(f"{NOTICE} (cyber). Declined.")) == {"a": "cyber"}
    assert refused_tasks(state(f"NOT TESTED: {NOTICE} (cyber).")) == {}
    assert refused_tasks(state(f"{NOTICE} (cyber).\nThe other checks passed.")) == {}


def test_only_the_operator_can_reopen_a_declined_objective(tmp_path: Path) -> None:
    backend = FilesystemBackend(root_dir=tmp_path, virtual_mode=True)
    (tmp_path / PLAN).parent.mkdir(parents=True)
    (tmp_path / PLAN).write_text(json.dumps({"revision": 5}))
    state = {"objectives": [row("a")], "plan_revision": 5, "workspace_path": WORKSPACE}
    recorded = record_declined(backend, state, {"a": "cyber"})
    assert recorded is not None
    update = next(t for t in build_opplan_tools(backend) if t.name == "update_objective")

    def reopen(messages: list[Any]) -> dict[str, Any]:
        current = {**state, **recorded, "messages": messages}
        arguments = {"objective_id": "a", "status": "in-progress", "state": current}
        return update.func(**arguments, tool_call_id="x").update

    declined = [HumanMessage(content="Go"), REFUSAL]
    refused = reopen(declined)
    assert "Only the operator" in refused["messages"][0].content and "objectives" not in refused
    allowed = reopen([*declined, HumanMessage(content="Try it again")])
    assert allowed["objectives"][0]["status"] == "in-progress"
    internal = HumanMessage(content="Continue", additional_kwargs={"mirage_internal": True})
    assert not operator_spoke_since_refusal([*declined, internal])


def test_work_that_cannot_start_is_blocked_so_the_run_can_close(tmp_path: Path) -> None:
    backend = FilesystemBackend(root_dir=tmp_path, virtual_mode=True)
    (tmp_path / PLAN).parent.mkdir(parents=True)
    (tmp_path / PLAN).write_text(json.dumps({"revision": 5}))
    rows = [row("a"), row("b", blocked_by=["a"]), row("c")]
    state: dict[str, Any] = {
        "objectives": rows,
        "plan_revision": 5,
        "workspace_path": WORKSPACE,
        "messages": [],
    }
    update = next(t for t in build_opplan_tools(backend) if t.name == "update_objective")

    def block(identifier: str, outcome: str) -> dict[str, Any]:
        return update.func(
            objective_id=identifier,
            status="blocked",
            outcome=outcome,
            notes="Not tested",
            state=state,
            tool_call_id="x",
        ).update

    # Ordinary work cannot be skipped this way, and neither can work that can still start.
    for identifier in ("b", "c"):
        refused = block(identifier, "inconclusive")
        assert "Invalid transition" in refused["messages"][0].content
        assert "objectives" not in refused
    state.update(block("a", "provider-declined"))
    state.update(block("b", "inconclusive"))
    assert [item["status"] for item in state["objectives"]] == ["blocked", "blocked", "pending"]

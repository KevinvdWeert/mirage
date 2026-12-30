"""Faults that made a run spend most of its time on its own plan."""

from pathlib import Path
from types import SimpleNamespace

import pytest
from deepagents.backends import FilesystemBackend
from langchain_core.messages import AIMessage, ToolMessage
from langchain_core.tools import StructuredTool
from langgraph.types import Command

from mirage.artifacts import (
    ActorContext,
    ArtifactDraft,
    ArtifactKind,
    ArtifactRegistry,
    CommitRequest,
    commit,
    create,
    list_artifacts,
)
from mirage.middleware import search_runtime, search_tools
from mirage.middleware.artifact_tools import persist_artifacts
from mirage.middleware.opplan_dispatch import planned_task_tool
from mirage.middleware.search_policy import SearchSession
from mirage.middleware.search_runtime import SearchRuntimeMiddleware
from mirage.tools import opplan as opplan_tools
from mirage.tools.opplan import build_opplan_tools
from mirage_core.types.engagement import Objective

SESSION = SearchSession(thread_id="t", run_id="r", started_at="2027-01-01T00:00:00+00:00")
WORKSPACE = "/workspace/engagement"


def message(result: ToolMessage | Command) -> ToolMessage:
    return result.update["messages"][-1] if isinstance(result, Command) else result


def objective(identifier: str, **changes: object) -> dict:
    row = {
        "id": identifier,
        "title": f"Objective {identifier}",
        "phase": "recon",
        "description": "Do the work",
        "acceptance_criteria": ["Evidence is saved"],
        "priority": 1,
        **changes,
    }
    return Objective.model_validate(row).model_dump(mode="json")


def plan(*rows: dict, revision: int = 4) -> dict:
    return {"objectives": list(rows), "plan_revision": revision, "plan_facts": []}


@pytest.fixture
def backend(tmp_path: Path) -> FilesystemBackend:
    return FilesystemBackend(root_dir=tmp_path, virtual_mode=True)


@pytest.fixture(autouse=True)
def bound_run(monkeypatch: pytest.MonkeyPatch) -> None:
    config = {"configurable": {"search_policy_version": 2}}
    monkeypatch.setattr(search_runtime, "get_config", lambda: config)
    monkeypatch.setattr(search_tools, "get_config", lambda: config)


@pytest.fixture
def opplan(backend: FilesystemBackend, monkeypatch: pytest.MonkeyPatch) -> dict:
    monkeypatch.setattr(opplan_tools, "_persist_opplan_to_backend", lambda *_a, **_k: None)
    return {tool.name: tool.func for tool in build_opplan_tools(backend)}


# ── Starting a specialist ─────────────────────────────────────────────


def dispatch(backend: FilesystemBackend, state: dict, revision: int, started: list) -> Command:
    """Send one task call through the real plan check and the real run middleware."""

    def specialist(description: str, subagent_type: str, runtime: object) -> str:
        started.append(description)
        return "done"

    async def aspecialist(description: str, subagent_type: str, runtime: object) -> str:
        raise AssertionError("not used")

    task = planned_task_tool(
        StructuredTool.from_function(
            name="task", func=specialist, coroutine=aspecialist, description="Delegate"
        )
    )
    args = {
        "description": "map the site",
        "subagent_type": "recon",
        "task_id": "o1",
        "plan_revision": revision,
    }
    call = {"name": "task", "id": f"call-{revision}", "args": args, "type": "tool_call"}
    state = {"messages": [AIMessage(content="", tool_calls=[call])], **state}

    def handler(request: SimpleNamespace) -> ToolMessage | Command:
        result = task.func(**args, runtime=SimpleNamespace(state=state, tool_call_id=call["id"]))
        return (
            result
            if isinstance(result, Command)
            else ToolMessage(content=result, tool_call_id=call["id"])
        )

    request = SimpleNamespace(tool_call=call, state=state)
    return SearchRuntimeMiddleware(backend).wrap_tool_call(request, handler)


def test_a_rejected_start_is_not_a_returned_specialist(backend: FilesystemBackend) -> None:
    started: list = []
    state = {
        **plan(objective("o1")),
        "search_state": SESSION.model_dump_json(),
        "search_task_events": {},
    }

    rejected = dispatch(backend, state, 1, started)

    assert message(rejected).status == "error"
    assert "was not started" in message(rejected).text
    assert not started
    assert not rejected.update.get("search_task_events")
    # The corrected call may follow at once, without a review of nothing.
    dispatch(backend, state, 4, started)
    assert started == ["map the site"]


def test_waiting_for_a_review_says_that_nothing_was_started(backend: FilesystemBackend) -> None:
    started: list = []
    state = {
        **plan(objective("o1")),
        "search_state": SESSION.model_dump_json(),
        "search_task_events": {"r:earlier": "o0"},
    }

    refused = dispatch(backend, state, 4, started)

    assert not started
    assert "was not started" in message(refused).text
    assert "review_search" in message(refused).text


# ── Keeping the plan ──────────────────────────────────────────────────


def test_an_existing_objective_is_kept_by_its_id_alone(opplan: dict) -> None:
    done = objective(
        "o1", status="completed", outcome="no-finding", evidence_refs=["a.md"], notes="Long note"
    )
    waiting = objective("o2", blocked_by=["o1"], priority=2)
    added = {key: value for key, value in objective("new", priority=3).items() if key != "id"}

    result = opplan["commit_opplan"](
        objectives=[{"id": "o1"}, {"id": "o2"}, {**added, "blocked_by": [1]}],
        expected_revision=4,
        state=plan(done, waiting),
        tool_call_id="c",
    )

    assert message(result).status == "success", message(result).text
    assert result.update["objectives"][:2] == [done, waiting]
    assert result.update["objectives"][2]["blocked_by"] == ["o2"]


def test_a_changed_finished_objective_is_still_refused(opplan: dict) -> None:
    done = objective("o1", status="completed", outcome="no-finding", evidence_refs=["a.md"])

    result = opplan["commit_opplan"](
        objectives=[{**done, "notes": "rewritten"}],
        expected_revision=4,
        state=plan(done),
        tool_call_id="c",
    )

    assert message(result).status == "error"
    assert "send only its id" in message(result).text


def test_an_update_tells_the_new_plan_revision(opplan: dict) -> None:
    result = opplan["update_objective"](
        objective_id="o1", state=plan(objective("o1")), status="in-progress", tool_call_id="u"
    )

    assert result.update["plan_revision"] == 5
    assert "OPPLAN revision is now 5" in message(result).text


def test_a_step_behind_cancelled_work_says_how_to_go_on(opplan: dict) -> None:
    state = plan(
        objective("o1", status="cancelled", outcome="invalidated"),
        objective("o2", status="blocked", outcome="invalidated", notes="n", blocked_by=["o1"]),
    )

    result = opplan["update_objective"](
        objective_id="o2",
        state=state,
        status="completed",
        outcome="no-finding",
        evidence_refs=["a.md"],
        tool_call_id="u",
    )

    assert message(result).status == "error"
    assert "o1 is cancelled" in message(result).text
    assert "commit_opplan" in message(result).text


def test_the_tool_does_not_promise_a_refused_transition() -> None:
    update = next(tool for tool in build_opplan_tools() if tool.name == "update_objective")
    assert "completed (abandon)" not in update.description


# ── Closing the run ───────────────────────────────────────────────────


def close(backend: FilesystemBackend, status: str) -> ToolMessage:
    registry = ArtifactRegistry()
    for kind, title, slug, metadata in (
        (ArtifactKind.HYPOTHESIS, "Hidden endpoints", "hidden-endpoints", {"status": status}),
        (ArtifactKind.ASSESSMENT_REPORT, "Report", "security-assessment-report", {}),
    ):
        draft = ArtifactDraft(kind=kind, title=title, slug=slug, body="b", metadata=metadata)
        registry = create(registry, draft, slug)
    for item in list_artifacts(registry):
        registry = commit(
            registry,
            CommitRequest(
                document_uuid=item.document_uuid,
                expected_revision=0,
                operation_key=str(item.document_uuid),
                reason="done",
            ),
            ActorContext(actor="system", role="mirage"),
        )
    registry = persist_artifacts(registry, backend, WORKSPACE)
    report = next(
        item
        for item in list_artifacts(registry)
        if item.draft.kind == ArtifactKind.ASSESSMENT_REPORT
    )
    finalize = next(
        tool for tool in search_tools.build_search_tools(backend) if tool.name == "finalize_search"
    )
    state = {
        "search_state": SESSION.model_copy(
            update={"reviewed_task_ids": ("r:a",)}
        ).model_dump_json(),
        "search_task_events": {"r:a": "o1"},
        "plan_revision": 0,
        "objectives": [],
        "artifact_registry": registry.model_dump_json(),
        "workspace_path": WORKSPACE,
    }
    request = search_tools.FinalizeSearchRequest(
        disposition="search_exhausted",
        report_document_uuid=report.document_uuid,
        plan_revision=0,
        reason="Nothing left to test",
    )
    return message(finalize.func(request, SimpleNamespace(state=state, tool_call_id="f")))


def test_a_run_with_a_refuted_hypothesis_closes(backend: FilesystemBackend) -> None:
    assert close(backend, "refuted").status == "success"


def test_an_open_hypothesis_says_what_to_change(backend: FilesystemBackend) -> None:
    refused = close(backend, "resolved")

    assert refused.status == "error"
    assert "HYP" in refused.text and "resolved" in refused.text
    for allowed in ("refuted", "blocked", "independently_verified"):
        assert allowed in refused.text


def test_the_agent_reads_the_closing_words_beforehand(backend: FilesystemBackend) -> None:
    finalize = next(
        tool for tool in search_tools.build_search_tools(backend) if tool.name == "finalize_search"
    )
    for allowed in ("refuted", "blocked", "independently_verified"):
        assert allowed in finalize.description

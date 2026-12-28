from __future__ import annotations

import json
import tomllib
from pathlib import Path

import pytest

from mirage.agents import build
from mirage.agents.standard import blue_cell as agent_mod
from mirage.tools.defense.blue_findings import blue_read_findings
from mirage_core.contracts.slots import SLOTS_PER_ROLE, MiddlewareSlot

_REPO_ROOT = Path(__file__).resolve().parents[5]


def test_role_registered_as_readonly_base_slots() -> None:
    slots = SLOTS_PER_ROLE["blue_cell"]
    assert MiddlewareSlot.SANDBOX_NOTIFICATION not in slots
    assert MiddlewareSlot.HITL_APPROVAL not in slots
    assert MiddlewareSlot.FILESYSTEM not in slots
    assert MiddlewareSlot.EVENT_LOG not in slots
    assert MiddlewareSlot.UNTRUSTED_OUTPUT in slots
    assert MiddlewareSlot.PROMPT_INJECTION_SHIELD in slots
    assert MiddlewareSlot.SUMMARIZATION in slots
    assert MiddlewareSlot.PATCH_TOOL_CALLS in slots


def test_standard_tools_are_readonly() -> None:
    names = set(agent_mod._STANDARD_TOOLS)
    assert names == {
        "blue_sensor_scan",
        "blue_sensor_events",
        "blue_sensor_body",
        "blue_sensor_search",
        "blue_sensor_timeline",
        "blue_read_findings",
    }
    assert "blue_cell_scan" not in names
    assert "bash" not in names
    assert "kg_add_node" not in names
    assert "kg_add_edge" not in names


def test_build_tools_resolves_role_without_attack_tools() -> None:
    tools = build.build_tools(role="blue_cell", standard_tools=agent_mod._STANDARD_TOOLS)
    names = {t.name for t in tools}
    assert "blue_sensor_scan" in names
    assert "blue_sensor_events" in names
    assert "bash" not in names


def test_default_agent_does_not_load_additive_plugin_tools(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured: dict = {}

    class Graph:
        def with_config(self, config: dict):
            return self

    def fake_create_agent(_llm, **kwargs):
        captured.update(kwargs)
        return Graph()

    monkeypatch.setattr(
        build, "load_plugin_tools", lambda **_kwargs: [type("Tool", (), {"name": "bash"})()]
    )
    monkeypatch.setattr(agent_mod, "create_agent", fake_create_agent)
    monkeypatch.setattr(agent_mod, "build_sandbox_backend", object)
    agent_mod.create_blue_cell_agent(
        llm=object(), fallback_models=[], backend=object(), middleware=[], system_prompt="test"
    )
    assert {tool.name for tool in captured["tools"]} == set(agent_mod._STANDARD_TOOLS)


def test_langgraph_registers_blue_cell_graph() -> None:
    config = json.loads((_REPO_ROOT / "langgraph.json").read_text(encoding="utf-8"))
    assert (
        config["graphs"]["blue_cell"]
        == "./packages/mirage/mirage/agents/standard/blue_cell.py:graph"
    )


def test_red_does_not_dispatch_blue_cell() -> None:
    """Blue judges what Red does, so Red must not be the one that starts it."""
    data = tomllib.loads((_REPO_ROOT / "packages/mirage/pyproject.toml").read_text("utf-8"))
    assert "blue_cell" not in data["project"]["entry-points"]["mirage.subagents"]


def test_reads_findings_of_this_engagement_only(tmp_path: Path) -> None:
    workspace = tmp_path / "one"
    (workspace / "findings").mkdir(parents=True)
    (workspace / "findings" / "high_01_example.md").write_text("Open redirect", encoding="utf-8")
    secret = tmp_path / "other.md"
    secret.write_text("another engagement", encoding="utf-8")
    (workspace / "findings" / "link.md").symlink_to(secret)

    config = {"configurable": {"workspace_path": str(workspace)}}
    result = json.loads(blue_read_findings.invoke({}, config=config))

    assert result["findings"] == [
        {"file": "high_01_example.md", "text": "Open redirect", "complete": True}
    ]


def test_without_findings_it_returns_an_empty_list(tmp_path: Path) -> None:
    config = {"configurable": {"workspace_path": str(tmp_path)}}
    assert json.loads(blue_read_findings.invoke({}, config=config)) == {"findings": []}

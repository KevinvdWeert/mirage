"""Real LangGraph tool requests for middleware tests.

A hand-written fake once carried ``tool_call_args`` and ``tool_call_id``, which
LangGraph's ``ToolCallRequest`` does not have. The middleware read those names,
so the tests passed while the RoE guard saw no command in production. Build
requests here, or let ``run_through_graph`` have LangGraph build them.
"""

from __future__ import annotations

from typing import Any, NotRequired, TypedDict

from langchain.agents.middleware import AgentMiddleware
from langchain_core.messages import AIMessage, ToolMessage
from langchain_core.tools import BaseTool, StructuredTool
from langgraph.graph import END, START, MessagesState, StateGraph
from langgraph.prebuilt import ToolNode
from langgraph.prebuilt.tool_node import ToolCallRequest


class ToolCallShape(TypedDict):
    name: str
    args: dict[str, Any]
    id: str


def make_tool(name: str) -> BaseTool:
    def _run(**_kwargs: Any) -> str:
        return "ran"

    return StructuredTool.from_function(func=_run, name=name, description=name)


def make_tool_request(
    tool_name: str,
    args: dict[str, Any],
    *,
    state: dict[str, Any] | None = None,
    runtime: Any = None,
    call_id: str = "tc-test",
) -> ToolCallRequest:
    return ToolCallRequest(
        tool_call={"name": tool_name, "args": args, "id": call_id, "type": "tool_call"},
        tool=make_tool(tool_name),
        state=state or {},
        runtime=runtime,
    )


class _EngagementState(MessagesState):
    workspace_path: NotRequired[str]
    engagement_name: NotRequired[str]


def run_through_graph(
    middleware: AgentMiddleware, tool: BaseTool, call: ToolCallShape, state: dict[str, Any]
) -> ToolMessage:
    """Run one tool call through a compiled graph, so LangGraph builds the request."""
    graph = StateGraph(_EngagementState)
    graph.add_node("tools", ToolNode([tool], wrap_tool_call=middleware.wrap_tool_call))
    graph.add_edge(START, "tools")
    graph.add_edge("tools", END)
    message = AIMessage(content="", tool_calls=[{**call, "type": "tool_call"}])
    result = graph.compile().invoke({"messages": [message], **state})
    answer = result["messages"][-1]
    assert isinstance(answer, ToolMessage)
    return answer

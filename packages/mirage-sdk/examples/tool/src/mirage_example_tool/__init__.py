"""Custom tool contributed to Mirage."""

from __future__ import annotations

from mirage_sdk import ToolProtocol


class HelloTool:
    """Minimal ToolProtocol-compliant tool."""

    name = "mirage_example_tool"
    description = "Hello-world tool scaffolded by mirage-sdk."

    def invoke(self, input: object, *, config: object | None = None) -> object:
        del config
        return f"hello from {self.name}: {input}"


def get_tools(role: str | None = None, **_: object) -> list[ToolProtocol]:
    """Plugin factory called by the framework's tool loader."""
    del role
    return [HelloTool()]
